import { Prisma, TipoConta, TipoMovimentacao } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { toIsoDate } from '../../lib/schemas';
import { fimDoMes, hojeData, inicioDaSemana, inicioDoMes, mesIso, somarDias } from '../../lib/datas';
import {
  contasEmAbertoPorVencimento,
  resumoContasEmAberto,
  type Agregado,
  type ResumoAbertoDto,
} from '../accounts/accounts.service';
import type { Agrupamento, DashboardQuery, FluxoCaixaQuery } from './dashboard.schemas';

type Decimal = Prisma.Decimal;
const ZERO = new Prisma.Decimal(0);

const MESES_EVOLUCAO = 6;
const TOP_CATEGORIAS = 5;
export const DIAS_PROJECAO = 30;

export interface Somas {
  receitas: Decimal;
  despesas: Decimal;
  qtdReceitas: number;
  qtdDespesas: number;
}

export async function somarPorTipo(where: Prisma.TransactionWhereInput): Promise<Somas> {
  const grupos = await prisma.transaction.groupBy({
    by: ['tipo'],
    where: { ...where, excluidoEm: null },
    _sum: { valor: true },
    _count: { _all: true },
  });
  const grupo = (tipo: TipoMovimentacao) => grupos.find((g) => g.tipo === tipo);
  const r = grupo(TipoMovimentacao.RECEITA);
  const d = grupo(TipoMovimentacao.DESPESA);
  return {
    receitas: r?._sum.valor ?? ZERO,
    despesas: d?._sum.valor ?? ZERO,
    qtdReceitas: r?._count._all ?? 0,
    qtdDespesas: d?._count._all ?? 0,
  };
}

async function saldo(filtroData: { lt?: Date; lte?: Date }): Promise<Decimal> {
  const s = await somarPorTipo({ data: filtroData });
  return s.receitas.minus(s.despesas);
}

export function percentual(parte: Decimal, todo: Decimal): number | null {
  if (todo.isZero()) return null;
  return parte.div(todo).times(100).toDecimalPlaces(1).toNumber();
}

const UNIDADE_SQL: Record<Agrupamento, string> = { dia: 'day', semana: 'week', mes: 'month' };

export interface Movimento {
  entradas: Decimal;
  saidas: Decimal;
}

// SQL parametrizado: a unidade vem de um mapa fixo e as datas vão como parâmetros.
export async function movimentosAgrupados(
  de: Date,
  ate: Date,
  agrupar: Agrupamento,
  filtroExtra: Prisma.Sql = Prisma.empty,
): Promise<Map<string, Movimento>> {
  const unidade = UNIDADE_SQL[agrupar];
  const linhas = await prisma.$queryRaw<Array<{ inicio: string; tipo: string; total: unknown }>>`
    SELECT to_char(date_trunc(${unidade}::text, t."data"::timestamp), 'YYYY-MM-DD') AS inicio,
           t."tipo"::text AS tipo,
           SUM(t."valor") AS total
      FROM "transacoes" t
     WHERE t."excluidoEm" IS NULL
       AND t."data" >= ${toIsoDate(de)}::date
       AND t."data" <= ${toIsoDate(ate)}::date
       ${filtroExtra}
     GROUP BY 1, 2`;

  const mapa = new Map<string, Movimento>();
  for (const l of linhas) {
    const atual = mapa.get(l.inicio) ?? { entradas: ZERO, saidas: ZERO };
    const total = new Prisma.Decimal(String(l.total ?? 0));
    if (l.tipo === TipoMovimentacao.RECEITA) atual.entradas = atual.entradas.plus(total);
    else atual.saidas = atual.saidas.plus(total);
    mapa.set(l.inicio, atual);
  }
  return mapa;
}

export interface Intervalo {
  chave: string;
  inicio: Date;
  fim: Date;
}

export function gerarIntervalos(de: Date, ate: Date, agrupar: Agrupamento): Intervalo[] {
  const lista: Intervalo[] = [];
  let cursor = agrupar === 'dia' ? de : agrupar === 'semana' ? inicioDaSemana(de) : inicioDoMes(de);
  while (cursor.getTime() <= ate.getTime()) {
    const proximo = agrupar === 'dia' ? somarDias(cursor, 1) : agrupar === 'semana' ? somarDias(cursor, 7) : inicioDoMes(cursor, 1);
    const fim = somarDias(proximo, -1);
    lista.push({
      chave: toIsoDate(cursor),
      inicio: cursor.getTime() < de.getTime() ? de : cursor,
      fim: fim.getTime() > ate.getTime() ? ate : fim,
    });
    cursor = proximo;
  }
  return lista;
}

export interface CategoriaResumoDto {
  categoriaId: number | null;
  nome: string;
  valor: string;
  quantidade: number;
  percentual: number;
}

export interface EvolucaoMesDto {
  mes: string;
  entradas: string;
  saidas: string;
}

export interface DashboardDto {
  mes: string;
  periodo: { de: string; ate: string };
  hoje: string;
  saldo: {
    atual: string;
    dataReferencia: string;
    mesAnterior: string;
    variacaoPercentual: number | null;
  };
  receitas: Agregado;
  despesas: Agregado;
  resultado: {
    valor: string;
    margemPercentual: number | null;
  };
  evolucao: EvolucaoMesDto[];
  despesasPorCategoria: CategoriaResumoDto[];
  receitasPorCategoria: CategoriaResumoDto[];
  contas: { receber: ResumoAbertoDto; pagar: ResumoAbertoDto };
  atualizadoEm: string;
}

export interface GrupoCategoria {
  categoriaId: number;
  nome: string;
  valor: Decimal;
  quantidade: number;
}

function resumirCategorias(grupos: GrupoCategoria[], total: Decimal): CategoriaResumoDto[] {
  const ordenados = [...grupos].sort((a, b) => b.valor.comparedTo(a.valor) || a.nome.localeCompare(b.nome, 'pt-BR'));
  const topo = ordenados.slice(0, TOP_CATEGORIAS);
  const resto = ordenados.slice(TOP_CATEGORIAS);
  const linha = (categoriaId: number | null, nome: string, valor: Decimal, quantidade: number): CategoriaResumoDto => ({
    categoriaId,
    nome,
    valor: valor.toFixed(2),
    quantidade,
    percentual: percentual(valor, total) ?? 0,
  });
  const linhas = topo.map((g) => linha(g.categoriaId, g.nome, g.valor, g.quantidade));
  if (resto.length > 0) {
    linhas.push(
      linha(
        null,
        'Outras',
        resto.reduce((s, g) => s.plus(g.valor), ZERO),
        resto.reduce((s, g) => s + g.quantidade, 0),
      ),
    );
  }
  return linhas;
}

export async function categoriasDoPeriodo(de: Date, ate: Date): Promise<Record<TipoMovimentacao, GrupoCategoria[]>> {
  const grupos = await prisma.transaction.groupBy({
    by: ['tipo', 'categoriaId'],
    where: { excluidoEm: null, data: { gte: de, lte: ate } },
    _sum: { valor: true },
    _count: { _all: true },
  });
  const ids = [...new Set(grupos.map((g) => g.categoriaId))];
  const categorias = ids.length
    ? await prisma.category.findMany({ where: { id: { in: ids } }, select: { id: true, nome: true } })
    : [];
  const nomes = new Map(categorias.map((c) => [c.id, c.nome]));

  const resultado: Record<TipoMovimentacao, GrupoCategoria[]> = { RECEITA: [], DESPESA: [] };
  for (const g of grupos) {
    resultado[g.tipo].push({
      categoriaId: g.categoriaId,
      nome: nomes.get(g.categoriaId) ?? `Categoria #${g.categoriaId}`,
      valor: g._sum.valor ?? ZERO,
      quantidade: g._count._all,
    });
  }
  return resultado;
}

export async function obterDashboard(q: DashboardQuery): Promise<DashboardDto> {
  const hoje = hojeData();
  const mesCorrente = inicioDoMes(hoje);
  const inicio = q.mes ?? mesCorrente;
  const fim = fimDoMes(inicio);
  const dataReferencia = inicio.getTime() === mesCorrente.getTime() ? hoje : fim;
  const fimMesAnterior = somarDias(inicio, -1);
  const inicioEvolucao = inicioDoMes(inicio, -(MESES_EVOLUCAO - 1));

  const [doMes, saldoAtual, saldoAnterior, movimentos, categorias, receber, pagar] = await Promise.all([
    somarPorTipo({ data: { gte: inicio, lte: fim } }),
    saldo({ lte: dataReferencia }),
    saldo({ lte: fimMesAnterior }),
    movimentosAgrupados(inicioEvolucao, fim, 'mes'),
    categoriasDoPeriodo(inicio, fim),
    resumoContasEmAberto(TipoConta.RECEBER, hoje),
    resumoContasEmAberto(TipoConta.PAGAR, hoje),
  ]);

  const evolucao: EvolucaoMesDto[] = [];
  for (let i = 0; i < MESES_EVOLUCAO; i += 1) {
    const mes = inicioDoMes(inicioEvolucao, i);
    const m = movimentos.get(toIsoDate(mes));
    evolucao.push({ mes: mesIso(mes), entradas: (m?.entradas ?? ZERO).toFixed(2), saidas: (m?.saidas ?? ZERO).toFixed(2) });
  }

  const resultado = doMes.receitas.minus(doMes.despesas);

  return {
    mes: mesIso(inicio),
    periodo: { de: toIsoDate(inicio), ate: toIsoDate(fim) },
    hoje: toIsoDate(hoje),
    saldo: {
      atual: saldoAtual.toFixed(2),
      dataReferencia: toIsoDate(dataReferencia),
      mesAnterior: saldoAnterior.toFixed(2),
      variacaoPercentual: percentual(saldoAtual.minus(saldoAnterior), saldoAnterior.abs()),
    },
    receitas: { valor: doMes.receitas.toFixed(2), quantidade: doMes.qtdReceitas },
    despesas: { valor: doMes.despesas.toFixed(2), quantidade: doMes.qtdDespesas },
    resultado: { valor: resultado.toFixed(2), margemPercentual: percentual(resultado, doMes.receitas) },
    evolucao,
    despesasPorCategoria: resumirCategorias(categorias.DESPESA, doMes.despesas),
    receitasPorCategoria: resumirCategorias(categorias.RECEITA, doMes.receitas),
    contas: { receber, pagar },
    atualizadoEm: new Date().toISOString(),
  };
}

export interface IntervaloFluxoDto {
  inicio: string;
  fim: string;
  saldoInicial: string;
  entradas: string;
  saidas: string;
  resultado: string;
  saldoFinal: string;
}

export interface ProjecaoDiaDto {
  data: string;
  entradas: string;
  saidas: string;
  saldo: string;
}

export interface ProjecaoDto {
  de: string;
  ate: string;
  dias: number;
  saldoAtual: string;
  aReceber: Agregado;
  aPagar: Agregado;
  vencidas: { receber: Agregado; pagar: Agregado };
  saldoProjetado: string;
  serie: ProjecaoDiaDto[];
}

export interface FluxoCaixaDto {
  de: string;
  ate: string;
  agrupar: Agrupamento;
  saldoInicial: string;
  intervalos: IntervaloFluxoDto[];
  totais: { entradas: string; saidas: string; resultado: string; saldoFinal: string };
  projecao: ProjecaoDto;
}

class Acumulador {
  quantidade = 0;
  valor: Decimal = ZERO;
  somar(quantidade: number, valor: Decimal): void {
    this.quantidade += quantidade;
    this.valor = this.valor.plus(valor);
  }
  dto(): Agregado {
    return { quantidade: this.quantidade, valor: this.valor.toFixed(2) };
  }
}

export async function projetar(hoje: Date, dias: number = DIAS_PROJECAO): Promise<ProjecaoDto> {
  const ate = somarDias(hoje, dias);
  const [saldoAtual, abertas] = await Promise.all([saldo({ lte: hoje }), contasEmAbertoPorVencimento(ate, hoje)]);

  const aReceber = new Acumulador();
  const aPagar = new Acumulador();
  const vencidasReceber = new Acumulador();
  const vencidasPagar = new Acumulador();
  const porDia = new Map<string, Movimento>();

  for (const a of abertas) {
    const vencida = a.vencimento.getTime() < hoje.getTime();
    const receber = a.tipo === TipoConta.RECEBER;
    (receber ? aReceber : aPagar).somar(a.quantidade, a.valor);
    if (vencida) (receber ? vencidasReceber : vencidasPagar).somar(a.quantidade, a.valor);

    // Vencidas entram no primeiro dia da projeção (ainda precisam ser pagas/recebidas).
    const chave = toIsoDate(vencida ? hoje : a.vencimento);
    const dia = porDia.get(chave) ?? { entradas: ZERO, saidas: ZERO };
    if (receber) dia.entradas = dia.entradas.plus(a.valor);
    else dia.saidas = dia.saidas.plus(a.valor);
    porDia.set(chave, dia);
  }

  const serie: ProjecaoDiaDto[] = [];
  let corrente = saldoAtual;
  for (let i = 0; i <= dias; i += 1) {
    const data = toIsoDate(somarDias(hoje, i));
    const m = porDia.get(data) ?? { entradas: ZERO, saidas: ZERO };
    corrente = corrente.plus(m.entradas).minus(m.saidas);
    serie.push({ data, entradas: m.entradas.toFixed(2), saidas: m.saidas.toFixed(2), saldo: corrente.toFixed(2) });
  }

  return {
    de: toIsoDate(hoje),
    ate: toIsoDate(ate),
    dias,
    saldoAtual: saldoAtual.toFixed(2),
    aReceber: aReceber.dto(),
    aPagar: aPagar.dto(),
    vencidas: { receber: vencidasReceber.dto(), pagar: vencidasPagar.dto() },
    saldoProjetado: saldoAtual.plus(aReceber.valor).minus(aPagar.valor).toFixed(2),
    serie,
  };
}

export async function obterFluxoCaixa(q: FluxoCaixaQuery): Promise<FluxoCaixaDto> {
  const hoje = hojeData();
  // Sem datas: mês corrente. Só uma das datas: completa com o mesmo mês.
  const de = q.de ?? (q.ate ? inicioDoMes(q.ate) : inicioDoMes(hoje));
  const ate = q.ate ?? fimDoMes(de);

  const [saldoInicial, movimentos, projecao] = await Promise.all([
    saldo({ lt: de }),
    movimentosAgrupados(de, ate, q.agrupar),
    projetar(hoje),
  ]);

  let corrente = saldoInicial;
  let entradas = ZERO;
  let saidas = ZERO;
  const intervalos = gerarIntervalos(de, ate, q.agrupar).map((i): IntervaloFluxoDto => {
    const m = movimentos.get(i.chave) ?? { entradas: ZERO, saidas: ZERO };
    const inicial = corrente;
    corrente = corrente.plus(m.entradas).minus(m.saidas);
    entradas = entradas.plus(m.entradas);
    saidas = saidas.plus(m.saidas);
    return {
      inicio: toIsoDate(i.inicio),
      fim: toIsoDate(i.fim),
      saldoInicial: inicial.toFixed(2),
      entradas: m.entradas.toFixed(2),
      saidas: m.saidas.toFixed(2),
      resultado: m.entradas.minus(m.saidas).toFixed(2),
      saldoFinal: corrente.toFixed(2),
    };
  });

  return {
    de: toIsoDate(de),
    ate: toIsoDate(ate),
    agrupar: q.agrupar,
    saldoInicial: saldoInicial.toFixed(2),
    intervalos,
    totais: {
      entradas: entradas.toFixed(2),
      saidas: saidas.toFixed(2),
      resultado: entradas.minus(saidas).toFixed(2),
      saldoFinal: corrente.toFixed(2),
    },
    projecao,
  };
}
