import { Prisma, TipoMovimentacao, type TipoMeta, type UnidadeMeta } from '@prisma/client';
import { toIsoDate } from '../../lib/schemas';
import { fimDoMes, hojeData, inicioDoMes, mesIso } from '../../lib/datas';
import { categoriasDoPeriodo, percentual, somarPorTipo, type Somas } from '../dashboard/dashboard.service';
import { linhaDre, taxaInadimplencia, type TaxaInadimplencia } from '../reports/reports.data';
import type { Agregado } from '../accounts/accounts.service';
import {
  REGRAS_TIPO,
  alvoProRata,
  avaliarSituacao,
  isTipoSuportado,
  janela,
  modoProgresso,
  percentualProgresso,
  periodoAnterior,
  trechoComparavel,
  type FaseMeta,
  type ModoProgresso,
  type SituacaoMeta,
} from './goals.regras';

type Decimal = Prisma.Decimal;
const ZERO = new Prisma.Decimal(0);

export interface ComponenteDto {
  rotulo: string;
  valor: string | null;
  unidade: UnidadeMeta;
}

export interface ProgressoDto {
  fase: FaseMeta;
  referencia: string | null;
  diasDecorridos: number;
  dias: number;
  realizado: string | null;
  esperado: string | null;
  percentual: number | null;
  modo: ModoProgresso;
  situacao: SituacaoMeta;
  componentes: ComponenteDto[];
  comparacao: { de: string; ate: string } | null;
}

export interface MetaCalculavel {
  tipo: TipoMeta;
  valorAlvo: Decimal;
  periodoInicio: Date;
  periodoFim: Date;
  categoriaId: number | null;
}

const moeda = (v: Decimal): string => v.toFixed(2);
const dec = (v: number | null): Decimal | null => (v === null ? null : new Prisma.Decimal(v));

// Cache por requisição: metas do mesmo período/categoria compartilham a mesma consulta.
export class CalculadoraMetas {
  private readonly somas = new Map<string, Promise<Somas>>();
  private readonly inadimplencia = new Map<string, Promise<TaxaInadimplencia>>();
  readonly hoje: Date;

  constructor(agora: Date = new Date()) {
    this.hoje = hojeData(agora);
  }

  somar(de: Date, ate: Date, categoriaId: number | null = null): Promise<Somas> {
    const chave = `${toIsoDate(de)}|${toIsoDate(ate)}|${categoriaId ?? ''}`;
    let p = this.somas.get(chave);
    if (!p) {
      p = somarPorTipo({ data: { gte: de, lte: ate }, ...(categoriaId ? { categoriaId } : {}) });
      this.somas.set(chave, p);
    }
    return p;
  }

  taxaInadimplencia(de: Date, ate: Date): Promise<TaxaInadimplencia> {
    const chave = `${toIsoDate(de)}|${toIsoDate(ate)}`;
    let p = this.inadimplencia.get(chave);
    if (!p) {
      p = taxaInadimplencia(de, ate, this.hoje);
      this.inadimplencia.set(chave, p);
    }
    return p;
  }

  async progresso(meta: MetaCalculavel): Promise<ProgressoDto> {
    const j = janela(meta.periodoInicio, meta.periodoFim, this.hoje);
    const base = { fase: j.fase, dias: j.dias, diasDecorridos: j.diasDecorridos, referencia: j.corte ? toIsoDate(j.corte) : null };

    if (!isTipoSuportado(meta.tipo)) {
      return { ...base, realizado: null, esperado: null, percentual: null, modo: 'ATINGIMENTO', situacao: 'SEM_DADOS', componentes: [], comparacao: null };
    }
    const regra = REGRAS_TIPO[meta.tipo];
    const modo = modoProgresso(regra);

    if (j.corte === null) {
      return { ...base, realizado: null, esperado: null, percentual: null, modo, situacao: 'FUTURA', componentes: [], comparacao: null };
    }

    const { valor, componentes, comparacao } = await this.realizado(meta, j.corte, j.diasDecorridos, j.fase);
    const esperado = alvoProRata({ regra, alvo: meta.valorAlvo, janela: j });

    return {
      ...base,
      realizado: valor === null ? null : regra.unidade === 'MOEDA' ? moeda(valor) : valor.toFixed(1),
      esperado: esperado === null ? null : moeda(esperado),
      percentual: percentualProgresso(regra, meta.valorAlvo, valor),
      modo,
      situacao: avaliarSituacao({ regra, alvo: meta.valorAlvo, realizado: valor, janela: j }),
      componentes,
      comparacao,
    };
  }

  private async realizado(
    meta: MetaCalculavel,
    corte: Date,
    diasDecorridos: number,
    fase: FaseMeta,
  ): Promise<{ valor: Decimal | null; componentes: ComponenteDto[]; comparacao: { de: string; ate: string } | null }> {
    const de = meta.periodoInicio;
    const sem = { comparacao: null };

    switch (meta.tipo) {
      case 'FATURAMENTO': {
        const s = await this.somar(de, corte, meta.categoriaId);
        return { ...sem, valor: s.receitas, componentes: [{ rotulo: `Receitas (${s.qtdReceitas})`, valor: moeda(s.receitas), unidade: 'MOEDA' }] };
      }
      case 'TETO_DESPESAS': {
        const s = await this.somar(de, corte, meta.categoriaId);
        return { ...sem, valor: s.despesas, componentes: [{ rotulo: `Despesas (${s.qtdDespesas})`, valor: moeda(s.despesas), unidade: 'MOEDA' }] };
      }
      case 'LUCRO':
      case 'MARGEM_LUCRO': {
        const s = await this.somar(de, corte);
        const lucro = s.receitas.minus(s.despesas);
        const componentes: ComponenteDto[] = [
          { rotulo: 'Receitas', valor: moeda(s.receitas), unidade: 'MOEDA' },
          { rotulo: 'Despesas', valor: moeda(s.despesas), unidade: 'MOEDA' },
        ];
        if (meta.tipo === 'LUCRO') return { ...sem, valor: lucro, componentes };
        componentes.push({ rotulo: lucro.isNegative() ? 'Prejuízo' : 'Lucro', valor: moeda(lucro), unidade: 'MOEDA' });
        return { ...sem, valor: dec(percentual(lucro, s.receitas)), componentes };
      }
      case 'CRESCIMENTO_RECEITA': {
        const anterior = periodoAnterior(de, meta.periodoFim);
        const trecho = fase === 'ANDAMENTO' ? trechoComparavel(anterior, diasDecorridos) : anterior;
        const [atual, ant] = await Promise.all([this.somar(de, corte), this.somar(trecho.de, trecho.ate)]);
        const taxa = percentual(atual.receitas.minus(ant.receitas), ant.receitas.abs());
        return {
          valor: dec(taxa),
          componentes: [
            { rotulo: 'Receitas no período', valor: moeda(atual.receitas), unidade: 'MOEDA' },
            { rotulo: 'Receitas no período anterior', valor: moeda(ant.receitas), unidade: 'MOEDA' },
          ],
          comparacao: { de: toIsoDate(trecho.de), ate: toIsoDate(trecho.ate) },
        };
      }
      case 'INADIMPLENCIA': {
        // Títulos com vencimento no período; situação (vencido/recebido) de hoje, mesma regra do relatório.
        const t = await this.taxaInadimplencia(de, meta.periodoFim);
        return {
          ...sem,
          valor: dec(t.taxa),
          componentes: [
            { rotulo: `Vencido e não recebido (${t.quantidadeVencidos})`, valor: moeda(t.vencido), unidade: 'MOEDA' },
            { rotulo: 'Total a receber já vencido', valor: moeda(t.exigivel), unidade: 'MOEDA' },
          ],
        };
      }
      default:
        return { ...sem, valor: null, componentes: [] };
    }
  }
}

export interface IndicadoresDto {
  mes: string;
  periodo: { de: string; ate: string };
  referencia: string;
  parcial: boolean;
  comparacao: { de: string; ate: string };
  receitas: Agregado;
  despesas: Agregado;
  resultado: string;
  anterior: { receitas: string; despesas: string };
  lucratividade: number | null;
  // Exige capital investido/patrimônio, que o sistema não registra
  rentabilidade: { disponivel: false; valor: null; motivo: string };
  crescimentoReceita: number | null;
  variacaoDespesas: number | null;
  pontoEquilibrio: {
    valor: string | null;
    custosFixos: string;
    custosVariaveis: string;
    margemContribuicao: number | null;
    margemSeguranca: number | null;
  };
  ticketMedio: string | null;
  atualizadoEm: string;
}

export const MOTIVO_RENTABILIDADE =
  'A rentabilidade (lucro ÷ capital investido) exige o valor do capital investido ou do patrimônio líquido, que o sistema não registra.';

const LINHAS_VARIAVEIS = new Set(['DEDUCOES', 'CUSTOS']);

export async function obterIndicadores(mes: Date | undefined, agora: Date = new Date()): Promise<IndicadoresDto> {
  const hoje = hojeData(agora);
  const inicio = mes ?? inicioDoMes(hoje);
  const fim = fimDoMes(inicio);
  const j = janela(inicio, fim, hoje);
  const parcial = j.fase === 'ANDAMENTO';
  const corte = j.corte ?? fim; // mês futuro: calcula o mês inteiro (normalmente vazio)
  const anterior = periodoAnterior(inicio, fim);
  const trecho = parcial ? trechoComparavel(anterior, j.diasDecorridos) : anterior;

  const [atual, ant, categorias] = await Promise.all([
    somarPorTipo({ data: { gte: inicio, lte: corte } }),
    somarPorTipo({ data: { gte: trecho.de, lte: trecho.ate } }),
    categoriasDoPeriodo(inicio, corte),
  ]);

  const resultado = atual.receitas.minus(atual.despesas);

  // Ponto de equilíbrio simplificado: variáveis = deduções + custos; fixos = demais despesas.
  const variaveis = categorias[TipoMovimentacao.DESPESA]
    .filter((c) => LINHAS_VARIAVEIS.has(linhaDre(TipoMovimentacao.DESPESA, c.nome)))
    .reduce((s, c) => s.plus(c.valor), ZERO);
  const fixos = atual.despesas.minus(variaveis);
  const contribuicao = atual.receitas.minus(variaveis);
  const pe = atual.receitas.gt(0) && contribuicao.gt(0) ? fixos.times(atual.receitas).div(contribuicao).toDecimalPlaces(2) : null;

  return {
    mes: mesIso(inicio),
    periodo: { de: toIsoDate(inicio), ate: toIsoDate(fim) },
    referencia: toIsoDate(corte),
    parcial,
    comparacao: { de: toIsoDate(trecho.de), ate: toIsoDate(trecho.ate) },
    receitas: { valor: moeda(atual.receitas), quantidade: atual.qtdReceitas },
    despesas: { valor: moeda(atual.despesas), quantidade: atual.qtdDespesas },
    resultado: moeda(resultado),
    anterior: { receitas: moeda(ant.receitas), despesas: moeda(ant.despesas) },
    lucratividade: percentual(resultado, atual.receitas),
    rentabilidade: { disponivel: false, valor: null, motivo: MOTIVO_RENTABILIDADE },
    crescimentoReceita: percentual(atual.receitas.minus(ant.receitas), ant.receitas.abs()),
    variacaoDespesas: percentual(atual.despesas.minus(ant.despesas), ant.despesas.abs()),
    pontoEquilibrio: {
      valor: pe === null ? null : moeda(pe),
      custosFixos: moeda(fixos),
      custosVariaveis: moeda(variaveis),
      margemContribuicao: percentual(contribuicao, atual.receitas),
      margemSeguranca: pe === null ? null : percentual(atual.receitas.minus(pe), atual.receitas),
    },
    ticketMedio: atual.qtdReceitas > 0 ? moeda(atual.receitas.div(atual.qtdReceitas).toDecimalPlaces(2)) : null,
    atualizadoEm: new Date().toISOString(),
  };
}
