import { Prisma, StatusConta, TipoConta, TipoMovimentacao, TipoRelatorio, type FormaPagamento } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { AppError } from '../../errors/AppError';
import { toIsoDate } from '../../lib/schemas';
import { diferencaEmDias, fimDoMes, hojeData, somarDias } from '../../lib/datas';
import { normalizarTexto } from '../categories/categorization';
import { filtroStatus, statusEfetivo } from '../accounts/accounts.service';
import { gerarIntervalos, movimentosAgrupados, obterFluxoCaixa, percentual, projetar } from '../dashboard/dashboard.service';
import type { Agrupamento } from '../dashboard/dashboard.schemas';
import type { FiltrosRelatorio } from './reports.schemas';
import {
  NOME_RELATORIO,
  ROTULO_STATUS_CONTA,
  formatarData,
  rotuloMes,
  rotuloPeriodo,
} from './reports.format';
import type {
  FiltroLegivel,
  ItemResumo,
  LinhaRelatorio,
  ParametrosRelatorio,
  RelatorioDados,
  SecaoRelatorio,
  ValorCelula,
} from './reports.types';

type Decimal = Prisma.Decimal;
const ZERO = new Prisma.Decimal(0);

export const MAX_LINHAS = 5000;
export const DIAS_PROJECAO_RELATORIO = 90;
const MARCOS_PROJECAO = [30, 60, 90] as const;

interface Aplicaveis {
  categoria: boolean;
  contraparte: boolean;
  tipoMovimentacao: boolean;
  status: boolean;
}

export const FILTROS_APLICAVEIS: Record<TipoRelatorio, Aplicaveis> = {
  RECEITAS: { categoria: true, contraparte: true, tipoMovimentacao: false, status: false },
  DESPESAS: { categoria: true, contraparte: true, tipoMovimentacao: false, status: false },
  FLUXO_CAIXA: { categoria: false, contraparte: false, tipoMovimentacao: false, status: false },
  CONTAS_PAGAR: { categoria: true, contraparte: true, tipoMovimentacao: false, status: true },
  CONTAS_RECEBER: { categoria: true, contraparte: true, tipoMovimentacao: false, status: true },
  CATEGORIAS: { categoria: true, contraparte: true, tipoMovimentacao: true, status: false },
  COMPARATIVO_MENSAL: { categoria: true, contraparte: true, tipoMovimentacao: true, status: false },
  DRE: { categoria: false, contraparte: false, tipoMovimentacao: false, status: false },
  INADIMPLENCIA: { categoria: true, contraparte: true, tipoMovimentacao: false, status: false },
  PROJECAO: { categoria: false, contraparte: false, tipoMovimentacao: false, status: false },
};

const TIPO_CATEGORIA_ESPERADO: Partial<Record<TipoRelatorio, TipoMovimentacao>> = {
  RECEITAS: TipoMovimentacao.RECEITA,
  DESPESAS: TipoMovimentacao.DESPESA,
  CONTAS_PAGAR: TipoMovimentacao.DESPESA,
  CONTAS_RECEBER: TipoMovimentacao.RECEITA,
  INADIMPLENCIA: TipoMovimentacao.RECEITA,
};

const FORMA_PAGAMENTO_LABEL: Record<FormaPagamento, string> = {
  PIX: 'Pix',
  DINHEIRO: 'Dinheiro',
  CARTAO_CREDITO: 'Cartão de crédito',
  CARTAO_DEBITO: 'Cartão de débito',
  BOLETO: 'Boleto',
  TRANSFERENCIA: 'Transferência',
  OUTRO: 'Outro',
};

const ROTULO_STATUS_FILTRO: Record<NonNullable<ParametrosRelatorio['status']>, string> = {
  PENDENTE: 'Pendentes (a vencer)',
  VENCIDO: 'Vencidas',
  PAGO: 'Pagas/recebidas',
  ABERTO: 'Em aberto (pendentes e vencidas)',
};

function data(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

function dinheiro(v: Decimal): string {
  return v.toFixed(2);
}

function erroCampo(campo: string, mensagem: string): AppError {
  return AppError.badRequest(mensagem, [{ campo, mensagem }]);
}

function muitoGrande(): AppError {
  return new AppError(
    400,
    'REPORT_TOO_LARGE',
    `O relatório passaria de ${MAX_LINHAS.toLocaleString('pt-BR')} linhas. Reduza o período ou aplique filtros.`,
  );
}

function padraoLike(texto: string): string {
  return `%${texto.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

export function normalizarParametros(q: FiltrosRelatorio, hoje: Date): ParametrosRelatorio {
  const aplica = FILTROS_APLICAVEIS[q.tipo];
  const projecao = q.tipo === TipoRelatorio.PROJECAO;
  const de = projecao || !q.de ? hoje : q.de;
  const ate = projecao || !q.ate ? somarDias(hoje, DIAS_PROJECAO_RELATORIO) : q.ate;
  const p: ParametrosRelatorio = { tipo: q.tipo, de: toIsoDate(de), ate: toIsoDate(ate) };
  if (aplica.categoria && q.categoriaId) p.categoriaId = q.categoriaId;
  if (aplica.contraparte && q.contraparte) p.contraparte = q.contraparte;
  if (aplica.tipoMovimentacao && q.tipoMovimentacao) p.tipoMovimentacao = q.tipoMovimentacao;
  if (aplica.status && q.status) p.status = q.status;
  return p;
}

function whereTransacoes(p: ParametrosRelatorio, tipo?: TipoMovimentacao): Prisma.TransactionWhereInput {
  const where: Prisma.TransactionWhereInput = { excluidoEm: null, data: { gte: data(p.de), lte: data(p.ate) } };
  const t = tipo ?? p.tipoMovimentacao;
  if (t) where.tipo = t;
  if (p.categoriaId) where.categoriaId = p.categoriaId;
  if (p.contraparte) {
    // Transações não têm cliente/fornecedor: busca na descrição e na contraparte da conta de origem.
    where.OR = [
      { descricao: { contains: p.contraparte, mode: 'insensitive' } },
      { contaOrigem: { is: { contraparte: { contains: p.contraparte, mode: 'insensitive' } } } },
    ];
  }
  return where;
}

function sqlFiltroTransacoes(p: ParametrosRelatorio): Prisma.Sql {
  const partes: Prisma.Sql[] = [];
  if (p.tipoMovimentacao) partes.push(Prisma.sql`AND t."tipo"::text = ${p.tipoMovimentacao}`);
  if (p.categoriaId) partes.push(Prisma.sql`AND t."categoriaId" = ${p.categoriaId}`);
  if (p.contraparte) {
    const padrao = padraoLike(p.contraparte);
    partes.push(
      Prisma.sql`AND (t."descricao" ILIKE ${padrao} OR EXISTS (SELECT 1 FROM "contas" c WHERE c."transacaoId" = t."id" AND c."contraparte" ILIKE ${padrao}))`,
    );
  }
  return partes.length ? Prisma.join(partes, ' ') : Prisma.empty;
}

async function nomesCategorias(ids: number[]): Promise<Map<number, string>> {
  if (ids.length === 0) return new Map();
  const cats = await prisma.category.findMany({ where: { id: { in: ids } }, select: { id: true, nome: true } });
  return new Map(cats.map((c) => [c.id, c.nome]));
}

function rotuloIntervalo(inicio: Date, fim: Date): string {
  const i = toIsoDate(inicio);
  const f = toIsoDate(fim);
  if (i === f) return formatarData(i);
  if (i.endsWith('-01') && f === toIsoDate(fimDoMes(inicio))) return rotuloMes(i);
  return `${formatarData(i).slice(0, 5)} a ${formatarData(f)}`;
}

interface Corpo {
  resumo: ItemResumo[];
  secoes: SecaoRelatorio[];
  notas: string[];
}

async function relatorioTransacoes(p: ParametrosRelatorio, tipo: TipoMovimentacao): Promise<Corpo> {
  const where = whereTransacoes(p, tipo);
  const [itens, soma, grupos] = await Promise.all([
    prisma.transaction.findMany({
      where,
      select: {
        id: true,
        data: true,
        descricao: true,
        valor: true,
        formaPagamento: true,
        categoria: { select: { nome: true } },
        contaOrigem: { select: { contraparte: true } },
      },
      orderBy: [{ data: 'asc' }, { id: 'asc' }],
      take: MAX_LINHAS + 1,
    }),
    prisma.transaction.aggregate({ where, _sum: { valor: true }, _count: { _all: true } }),
    prisma.transaction.groupBy({ by: ['categoriaId'], where, _sum: { valor: true }, _count: { _all: true } }),
  ]);
  if (itens.length > MAX_LINHAS) throw muitoGrande();

  const total = soma._sum.valor ?? ZERO;
  const quantidade = soma._count._all;
  const nomes = await nomesCategorias(grupos.map((g) => g.categoriaId));
  const porCategoria = grupos
    .map((g) => ({ nome: nomes.get(g.categoriaId) ?? `Categoria #${g.categoriaId}`, valor: g._sum.valor ?? ZERO, qtd: g._count._all }))
    .sort((a, b) => b.valor.comparedTo(a.valor) || a.nome.localeCompare(b.nome, 'pt-BR'));

  const plural = tipo === TipoMovimentacao.RECEITA ? 'Receitas' : 'Despesas';
  return {
    resumo: [
      { rotulo: `Total de ${plural.toLowerCase()}`, valor: dinheiro(total), tipo: 'moeda' },
      { rotulo: 'Lançamentos', valor: quantidade, tipo: 'inteiro' },
      { rotulo: 'Valor médio por lançamento', valor: quantidade ? dinheiro(total.div(quantidade).toDecimalPlaces(2)) : null, tipo: 'moeda' },
    ],
    secoes: [
      {
        titulo: `${plural} por categoria`,
        colunas: [
          { chave: 'categoria', titulo: 'Categoria', tipo: 'texto' },
          { chave: 'quantidade', titulo: 'Lançamentos', tipo: 'inteiro' },
          { chave: 'valor', titulo: 'Valor', tipo: 'moeda' },
          { chave: 'percentual', titulo: '% do total', tipo: 'percentual' },
        ],
        linhas: porCategoria.map((c) => ({
          valores: { categoria: c.nome, quantidade: c.qtd, valor: dinheiro(c.valor), percentual: percentual(c.valor, total) },
        })),
        total: { categoria: 'Total', quantidade, valor: dinheiro(total), percentual: total.isZero() ? null : 100 },
      },
      {
        titulo: `${plural} do período`,
        colunas: [
          { chave: 'data', titulo: 'Data', tipo: 'data' },
          { chave: 'descricao', titulo: 'Descrição', tipo: 'texto' },
          { chave: 'contraparte', titulo: tipo === TipoMovimentacao.RECEITA ? 'Cliente' : 'Fornecedor', tipo: 'texto' },
          { chave: 'categoria', titulo: 'Categoria', tipo: 'texto' },
          { chave: 'forma', titulo: 'Forma de pagamento', tipo: 'texto' },
          { chave: 'valor', titulo: 'Valor', tipo: 'moeda' },
        ],
        linhas: itens.map((t) => ({
          valores: {
            data: toIsoDate(t.data),
            descricao: t.descricao,
            contraparte: t.contaOrigem?.contraparte ?? null,
            categoria: t.categoria.nome,
            forma: t.formaPagamento ? FORMA_PAGAMENTO_LABEL[t.formaPagamento] : null,
            valor: dinheiro(t.valor),
          },
        })),
        total: { data: null, descricao: `Total (${quantidade} lançamento${quantidade === 1 ? '' : 's'})`, valor: dinheiro(total) },
      },
    ],
    notas: p.contraparte
      ? ['O filtro de cliente/fornecedor procura o texto na descrição da transação e no cliente/fornecedor da conta que a originou (baixas).']
      : [],
  };
}

const ROTULO_AGRUPAMENTO: Record<Agrupamento, string> = { dia: 'dia', semana: 'semana', mes: 'mês' };

async function relatorioFluxoCaixa(p: ParametrosRelatorio): Promise<Corpo> {
  const de = data(p.de);
  const ate = data(p.ate);
  const dias = diferencaEmDias(de, ate) + 1;
  const agrupar: Agrupamento = dias <= 31 ? 'dia' : dias <= 92 ? 'semana' : 'mes';
  const f = await obterFluxoCaixa({ de, ate, agrupar });

  return {
    resumo: [
      { rotulo: 'Saldo inicial', valor: f.saldoInicial, tipo: 'moeda' },
      { rotulo: 'Entradas', valor: f.totais.entradas, tipo: 'moeda' },
      { rotulo: 'Saídas', valor: f.totais.saidas, tipo: 'moeda' },
      { rotulo: 'Resultado', valor: f.totais.resultado, tipo: 'moeda' },
      { rotulo: 'Saldo final', valor: f.totais.saldoFinal, tipo: 'moeda' },
    ],
    secoes: [
      {
        titulo: `Fluxo de caixa por ${ROTULO_AGRUPAMENTO[agrupar]}`,
        colunas: [
          { chave: 'inicio', titulo: 'Início', tipo: 'data' },
          { chave: 'fim', titulo: 'Fim', tipo: 'data' },
          { chave: 'saldoInicial', titulo: 'Saldo inicial', tipo: 'moeda' },
          { chave: 'entradas', titulo: 'Entradas', tipo: 'moeda' },
          { chave: 'saidas', titulo: 'Saídas', tipo: 'moeda' },
          { chave: 'resultado', titulo: 'Resultado', tipo: 'moeda' },
          { chave: 'saldoFinal', titulo: 'Saldo final', tipo: 'moeda' },
        ],
        linhas: f.intervalos.map((i) => ({ valores: { ...i } })),
        total: {
          inicio: p.de,
          fim: p.ate,
          saldoInicial: f.saldoInicial,
          entradas: f.totais.entradas,
          saidas: f.totais.saidas,
          resultado: f.totais.resultado,
          saldoFinal: f.totais.saldoFinal,
        },
      },
    ],
    notas: [
      `Agrupado por ${ROTULO_AGRUPAMENTO[agrupar]} (até 31 dias: por dia; até 92: por semana, de segunda a domingo; acima: por mês).`,
      'O saldo considera todas as transações registradas (sem saldo de abertura); filtros de categoria e cliente/fornecedor não se aplicam ao fluxo de caixa.',
    ],
  };
}

async function relatorioContas(p: ParametrosRelatorio, tipo: TipoConta, hoje: Date): Promise<Corpo> {
  const where: Prisma.AccountWhereInput = {
    AND: [
      { excluidoEm: null, tipo, vencimento: { gte: data(p.de), lte: data(p.ate) } },
      p.categoriaId ? { categoriaId: p.categoriaId } : {},
      p.contraparte ? { contraparte: { contains: p.contraparte, mode: 'insensitive' } } : {},
      filtroStatus(p.status, hoje),
    ],
  };
  const contas = await prisma.account.findMany({
    where,
    select: {
      id: true,
      descricao: true,
      contraparte: true,
      valor: true,
      vencimento: true,
      status: true,
      pagoEm: true,
      categoria: { select: { nome: true } },
      transacao: { select: { valor: true } },
    },
    orderBy: [{ vencimento: 'asc' }, { id: 'asc' }],
    take: MAX_LINHAS + 1,
  });
  if (contas.length > MAX_LINHAS) throw muitoGrande();

  const receber = tipo === TipoConta.RECEBER;
  const rotuloPago = receber ? 'Recebida' : 'Paga';
  let total = ZERO;
  let aberto = ZERO;
  let vencido = ZERO;
  let pago = ZERO;
  let qtdAberto = 0;
  let qtdVencido = 0;
  let qtdPago = 0;

  const linhas: LinhaRelatorio[] = contas.map((c) => {
    const status = statusEfetivo(c, hoje);
    const valorPago = status === StatusConta.PAGO ? (c.transacao?.valor ?? c.valor) : null;
    total = total.plus(c.valor);
    if (status === StatusConta.PAGO) {
      pago = pago.plus(valorPago ?? ZERO);
      qtdPago += 1;
    } else {
      aberto = aberto.plus(c.valor);
      qtdAberto += 1;
      if (status === StatusConta.VENCIDO) {
        vencido = vencido.plus(c.valor);
        qtdVencido += 1;
      }
    }
    return {
      valores: {
        vencimento: toIsoDate(c.vencimento),
        descricao: c.descricao,
        contraparte: c.contraparte,
        categoria: c.categoria?.nome ?? null,
        status: status === StatusConta.PAGO ? rotuloPago : ROTULO_STATUS_CONTA[status],
        atraso: status === StatusConta.VENCIDO ? diferencaEmDias(c.vencimento, hoje) : null,
        valor: dinheiro(c.valor),
        pagoEm: c.pagoEm ? toIsoDate(c.pagoEm) : null,
        valorPago: valorPago ? dinheiro(valorPago) : null,
      },
    };
  });

  return {
    resumo: [
      { rotulo: `Total (${contas.length} conta${contas.length === 1 ? '' : 's'})`, valor: dinheiro(total), tipo: 'moeda' },
      { rotulo: `Em aberto (${qtdAberto})`, valor: dinheiro(aberto), tipo: 'moeda' },
      { rotulo: `Vencidas (${qtdVencido})`, valor: dinheiro(vencido), tipo: 'moeda' },
      { rotulo: `${receber ? 'Recebidas' : 'Pagas'} (${qtdPago})`, valor: dinheiro(pago), tipo: 'moeda' },
    ],
    secoes: [
      {
        titulo: receber ? 'Contas a receber por vencimento' : 'Contas a pagar por vencimento',
        colunas: [
          { chave: 'vencimento', titulo: 'Vencimento', tipo: 'data' },
          { chave: 'descricao', titulo: 'Descrição', tipo: 'texto' },
          { chave: 'contraparte', titulo: receber ? 'Cliente' : 'Fornecedor', tipo: 'texto' },
          { chave: 'categoria', titulo: 'Categoria', tipo: 'texto' },
          { chave: 'status', titulo: 'Status', tipo: 'texto' },
          { chave: 'atraso', titulo: 'Dias de atraso', tipo: 'inteiro' },
          { chave: 'valor', titulo: 'Valor', tipo: 'moeda' },
          { chave: 'pagoEm', titulo: receber ? 'Recebida em' : 'Paga em', tipo: 'data' },
          { chave: 'valorPago', titulo: receber ? 'Valor recebido' : 'Valor pago', tipo: 'moeda' },
        ],
        linhas,
        total: { vencimento: null, descricao: 'Total', valor: dinheiro(total), valorPago: dinheiro(pago) },
      },
    ],
    notas: [
      `Período aplicado ao vencimento. Status calculado em ${formatarData(toIsoDate(hoje))}: vencida = não ${receber ? 'recebida' : 'paga'} com vencimento anterior a hoje.`,
    ],
  };
}

async function relatorioCategorias(p: ParametrosRelatorio): Promise<Corpo> {
  const grupos = await prisma.transaction.groupBy({
    by: ['tipo', 'categoriaId'],
    where: whereTransacoes(p),
    _sum: { valor: true },
    _count: { _all: true },
  });
  const nomes = await nomesCategorias(grupos.map((g) => g.categoriaId));

  const secao = (tipo: TipoMovimentacao): { secao: SecaoRelatorio; total: Decimal } => {
    const doTipo = grupos
      .filter((g) => g.tipo === tipo)
      .map((g) => ({ nome: nomes.get(g.categoriaId) ?? `Categoria #${g.categoriaId}`, valor: g._sum.valor ?? ZERO, qtd: g._count._all }))
      .sort((a, b) => b.valor.comparedTo(a.valor) || a.nome.localeCompare(b.nome, 'pt-BR'));
    const total = doTipo.reduce((s, c) => s.plus(c.valor), ZERO);
    const qtd = doTipo.reduce((s, c) => s + c.qtd, 0);
    return {
      total,
      secao: {
        titulo: tipo === TipoMovimentacao.RECEITA ? 'Receitas por categoria' : 'Despesas por categoria',
        colunas: [
          { chave: 'categoria', titulo: 'Categoria', tipo: 'texto' },
          { chave: 'quantidade', titulo: 'Lançamentos', tipo: 'inteiro' },
          { chave: 'valor', titulo: 'Valor', tipo: 'moeda' },
          { chave: 'percentual', titulo: '% do total', tipo: 'percentual' },
        ],
        linhas: doTipo.map((c) => ({
          valores: { categoria: c.nome, quantidade: c.qtd, valor: dinheiro(c.valor), percentual: percentual(c.valor, total) },
        })),
        total: { categoria: 'Total', quantidade: qtd, valor: dinheiro(total), percentual: total.isZero() ? null : 100 },
      },
    };
  };

  const tipos = p.tipoMovimentacao ? [p.tipoMovimentacao] : [TipoMovimentacao.RECEITA, TipoMovimentacao.DESPESA];
  const partes = tipos.map((t) => ({ tipo: t, ...secao(t) }));
  const totalDe = (t: TipoMovimentacao) => partes.find((x) => x.tipo === t)?.total ?? ZERO;
  const resumo: ItemResumo[] = [];
  if (tipos.includes(TipoMovimentacao.RECEITA)) resumo.push({ rotulo: 'Receitas', valor: dinheiro(totalDe(TipoMovimentacao.RECEITA)), tipo: 'moeda' });
  if (tipos.includes(TipoMovimentacao.DESPESA)) resumo.push({ rotulo: 'Despesas', valor: dinheiro(totalDe(TipoMovimentacao.DESPESA)), tipo: 'moeda' });
  if (tipos.length === 2) {
    resumo.push({
      rotulo: 'Resultado',
      valor: dinheiro(totalDe(TipoMovimentacao.RECEITA).minus(totalDe(TipoMovimentacao.DESPESA))),
      tipo: 'moeda',
    });
  }
  return { resumo, secoes: partes.map((x) => x.secao), notas: [] };
}

async function relatorioComparativo(p: ParametrosRelatorio): Promise<Corpo> {
  const de = data(p.de);
  const ate = data(p.ate);
  const movimentos = await movimentosAgrupados(de, ate, 'mes', sqlFiltroTransacoes(p));

  let anterior: { receitas: Decimal; despesas: Decimal; resultado: Decimal } | null = null;
  let totalReceitas = ZERO;
  let totalDespesas = ZERO;
  const linhas: LinhaRelatorio[] = gerarIntervalos(de, ate, 'mes').map((i) => {
    const m = movimentos.get(i.chave);
    const receitas = m?.entradas ?? ZERO;
    const despesas = m?.saidas ?? ZERO;
    const resultado = receitas.minus(despesas);
    totalReceitas = totalReceitas.plus(receitas);
    totalDespesas = totalDespesas.plus(despesas);
    const variacao = (atual: Decimal, ant: Decimal | undefined): ValorCelula =>
      ant === undefined ? null : percentual(atual.minus(ant), ant.abs());
    const linha: LinhaRelatorio = {
      valores: {
        mes: rotuloIntervalo(i.inicio, i.fim),
        receitas: dinheiro(receitas),
        varReceitas: variacao(receitas, anterior?.receitas),
        despesas: dinheiro(despesas),
        varDespesas: variacao(despesas, anterior?.despesas),
        resultado: dinheiro(resultado),
        varResultado: variacao(resultado, anterior?.resultado),
        margem: percentual(resultado, receitas),
      },
    };
    anterior = { receitas, despesas, resultado };
    return linha;
  });

  const resultado = totalReceitas.minus(totalDespesas);
  const meses = linhas.length;
  return {
    resumo: [
      { rotulo: 'Receitas no período', valor: dinheiro(totalReceitas), tipo: 'moeda' },
      { rotulo: 'Despesas no período', valor: dinheiro(totalDespesas), tipo: 'moeda' },
      { rotulo: 'Resultado', valor: dinheiro(resultado), tipo: 'moeda' },
      { rotulo: 'Resultado médio por mês', valor: meses ? dinheiro(resultado.div(meses).toDecimalPlaces(2)) : null, tipo: 'moeda' },
    ],
    secoes: [
      {
        titulo: 'Comparativo mês a mês',
        colunas: [
          { chave: 'mes', titulo: 'Mês', tipo: 'texto' },
          { chave: 'receitas', titulo: 'Receitas', tipo: 'moeda' },
          { chave: 'varReceitas', titulo: 'Var. receitas', tipo: 'percentual' },
          { chave: 'despesas', titulo: 'Despesas', tipo: 'moeda' },
          { chave: 'varDespesas', titulo: 'Var. despesas', tipo: 'percentual' },
          { chave: 'resultado', titulo: 'Resultado', tipo: 'moeda' },
          { chave: 'varResultado', titulo: 'Var. resultado', tipo: 'percentual' },
          { chave: 'margem', titulo: 'Margem', tipo: 'percentual' },
        ],
        linhas,
        total: {
          mes: 'Total',
          receitas: dinheiro(totalReceitas),
          varReceitas: null,
          despesas: dinheiro(totalDespesas),
          varDespesas: null,
          resultado: dinheiro(resultado),
          varResultado: null,
          margem: percentual(resultado, totalReceitas),
        },
      },
    ],
    notas: [
      'Variação: diferença em relação ao mês anterior da tabela, dividida pelo valor absoluto do mês anterior (vazia no primeiro mês ou quando o mês anterior é zero).',
      'Margem = resultado / receitas do mês. Meses no início ou no fim do período podem estar incompletos (o rótulo mostra os dias).',
    ],
  };
}

export type LinhaDre = 'RECEITA' | 'DEDUCOES' | 'CUSTOS' | 'PESSOAL' | 'ADMINISTRATIVAS' | 'COMERCIAIS' | 'OUTRAS';

const PALAVRAS_DRE: Array<[Exclude<LinhaDre, 'RECEITA' | 'OUTRAS'>, string[]]> = [
  ['DEDUCOES', ['imposto', 'tribut', 'simples nacional', 'deducao', 'deducoes', 'devolucao', 'devolucoes']],
  ['CUSTOS', ['fornecedor', 'mercadoria', 'materia prima', 'materia-prima', 'insumo', 'custo']],
  ['PESSOAL', ['folha', 'salario', 'pessoal', 'pro-labore', 'pro labore', 'beneficio', 'encargo']],
  ['COMERCIAIS', ['marketing', 'publicidade', 'propaganda', 'comissao', 'comissoes', 'anuncio']],
  [
    'ADMINISTRATIVAS',
    ['aluguel', 'condominio', 'utilidade', 'energia', 'agua', 'internet', 'telefon', 'servicos contratados', 'contab', 'administrativ', 'escritorio', 'software'],
  ],
];

export function linhaDre(tipo: TipoMovimentacao, nome: string): LinhaDre {
  if (tipo === TipoMovimentacao.RECEITA) return 'RECEITA';
  const n = normalizarTexto(nome);
  for (const [linha, palavras] of PALAVRAS_DRE) {
    if (palavras.some((p) => n.includes(p))) return linha;
  }
  return 'OUTRAS';
}

async function relatorioDre(p: ParametrosRelatorio): Promise<Corpo> {
  const grupos = await prisma.transaction.groupBy({
    by: ['tipo', 'categoriaId'],
    where: whereTransacoes(p),
    _sum: { valor: true },
  });
  const nomes = await nomesCategorias(grupos.map((g) => g.categoriaId));

  const porLinha = new Map<LinhaDre, Array<{ nome: string; valor: Decimal }>>();
  for (const g of grupos) {
    const nome = nomes.get(g.categoriaId) ?? `Categoria #${g.categoriaId}`;
    const linha = linhaDre(g.tipo, nome);
    const lista = porLinha.get(linha) ?? [];
    lista.push({ nome, valor: g._sum.valor ?? ZERO });
    porLinha.set(linha, lista);
  }
  const soma = (l: LinhaDre) => (porLinha.get(l) ?? []).reduce((s, c) => s.plus(c.valor), ZERO);

  const bruta = soma('RECEITA');
  const deducoes = soma('DEDUCOES');
  const liquida = bruta.minus(deducoes);
  const custos = soma('CUSTOS');
  const lucroBruto = liquida.minus(custos);
  const despesasOp = (['PESSOAL', 'ADMINISTRATIVAS', 'COMERCIAIS', 'OUTRAS'] as const).reduce((s, l) => s.plus(soma(l)), ZERO);
  const resultado = lucroBruto.minus(despesasOp);

  const av = (v: Decimal) => percentual(v, bruta);
  const linhas: LinhaRelatorio[] = [];
  const grupo = (descricao: string, linha: LinhaDre, sinal: 1 | -1) => {
    const total = soma(linha);
    const valor = sinal === 1 ? total : total.negated();
    linhas.push({ estilo: 'grupo', valores: { descricao, valor: dinheiro(valor), av: av(valor) } });
    const detalhes = [...(porLinha.get(linha) ?? [])].sort((a, b) => b.valor.comparedTo(a.valor) || a.nome.localeCompare(b.nome, 'pt-BR'));
    for (const d of detalhes) {
      const v = sinal === 1 ? d.valor : d.valor.negated();
      linhas.push({ nivel: 1, valores: { descricao: d.nome, valor: dinheiro(v), av: av(v) } });
    }
  };
  const subtotal = (descricao: string, valor: Decimal, estilo: 'subtotal' | 'total' = 'subtotal') =>
    linhas.push({ estilo, valores: { descricao, valor: dinheiro(valor), av: av(valor) } });

  grupo('Receita operacional bruta', 'RECEITA', 1);
  grupo('(-) Deduções e impostos sobre a receita', 'DEDUCOES', -1);
  subtotal('(=) Receita operacional líquida', liquida);
  grupo('(-) Custos operacionais (fornecedores e mercadorias)', 'CUSTOS', -1);
  subtotal('(=) Lucro bruto', lucroBruto);
  grupo('(-) Despesas com pessoal', 'PESSOAL', -1);
  grupo('(-) Despesas administrativas', 'ADMINISTRATIVAS', -1);
  grupo('(-) Despesas comerciais e de marketing', 'COMERCIAIS', -1);
  grupo('(-) Outras despesas operacionais', 'OUTRAS', -1);
  subtotal('(=) Total das despesas operacionais', despesasOp.negated());
  subtotal('(=) Resultado líquido do período', resultado, 'total');

  return {
    resumo: [
      { rotulo: 'Receita bruta', valor: dinheiro(bruta), tipo: 'moeda' },
      { rotulo: 'Receita líquida', valor: dinheiro(liquida), tipo: 'moeda' },
      { rotulo: 'Lucro bruto', valor: dinheiro(lucroBruto), tipo: 'moeda' },
      { rotulo: resultado.isNegative() ? 'Prejuízo do período' : 'Lucro do período', valor: dinheiro(resultado), tipo: 'moeda' },
      { rotulo: 'Margem líquida', valor: percentual(resultado, bruta), tipo: 'percentual' },
    ],
    secoes: [
      {
        titulo: 'Demonstrativo de resultado',
        colunas: [
          { chave: 'descricao', titulo: 'Descrição', tipo: 'texto' },
          { chave: 'valor', titulo: 'Valor', tipo: 'moeda' },
          { chave: 'av', titulo: '% da receita bruta', tipo: 'percentual' },
        ],
        linhas,
        total: null,
      },
    ],
    notas: [
      'DRE gerencial pelo regime de caixa: usa as transações registradas no período (data do lançamento).',
      'Mapeamento das categorias: receitas = receita bruta; Impostos (ou nomes com "imposto"/"tributo") = deduções; Fornecedores/mercadorias/insumos = custos; Folha de pagamento = pessoal; Aluguel, Utilidades e Serviços contratados = administrativas; Marketing = comerciais; demais categorias = outras despesas operacionais.',
      'Margem líquida = resultado / receita bruta (mesma margem do Dashboard).',
    ],
  };
}

const FAIXAS_ATRASO: Array<{ rotulo: string; min: number; max: number }> = [
  { rotulo: '1 a 30 dias', min: 1, max: 30 },
  { rotulo: '31 a 60 dias', min: 31, max: 60 },
  { rotulo: '61 a 90 dias', min: 61, max: 90 },
  { rotulo: 'Mais de 90 dias', min: 91, max: Number.POSITIVE_INFINITY },
];

// Taxa = vencido / exigível × 100 (exigível: vencimento anterior a hoje, recebido ou não).
export function baseInadimplencia(
  de: Date,
  ate: Date,
  extra: { categoriaId?: number; contraparte?: string } = {},
): Prisma.AccountWhereInput[] {
  return [
    { excluidoEm: null, tipo: TipoConta.RECEBER, vencimento: { gte: de, lte: ate } },
    extra.categoriaId ? { categoriaId: extra.categoriaId } : {},
    extra.contraparte ? { contraparte: { contains: extra.contraparte, mode: 'insensitive' } } : {},
  ];
}

function whereVencidas(base: Prisma.AccountWhereInput[], hoje: Date): Prisma.AccountWhereInput {
  return { AND: [...base, filtroStatus('VENCIDO', hoje)] };
}

function whereExigivel(base: Prisma.AccountWhereInput[], hoje: Date): Prisma.AccountWhereInput {
  return { AND: [...base, { vencimento: { lt: hoje } }] };
}

export interface TaxaInadimplencia {
  vencido: Decimal;
  quantidadeVencidos: number;
  exigivel: Decimal;
  taxa: number | null;
}

export async function taxaInadimplencia(de: Date, ate: Date, hoje: Date): Promise<TaxaInadimplencia> {
  const base = baseInadimplencia(de, ate);
  const [vencidas, exigivel] = await Promise.all([
    prisma.account.aggregate({ where: whereVencidas(base, hoje), _sum: { valor: true }, _count: { _all: true } }),
    prisma.account.aggregate({ where: whereExigivel(base, hoje), _sum: { valor: true } }),
  ]);
  const vencido = vencidas._sum.valor ?? ZERO;
  const totalExigivel = exigivel._sum.valor ?? ZERO;
  return {
    vencido,
    quantidadeVencidos: vencidas._count._all,
    exigivel: totalExigivel,
    taxa: percentual(vencido, totalExigivel),
  };
}

async function relatorioInadimplencia(p: ParametrosRelatorio, hoje: Date): Promise<Corpo> {
  const base = baseInadimplencia(data(p.de), data(p.ate), { categoriaId: p.categoriaId, contraparte: p.contraparte });
  const [vencidas, exigivel] = await Promise.all([
    prisma.account.findMany({
      where: whereVencidas(base, hoje),
      select: { id: true, descricao: true, contraparte: true, valor: true, vencimento: true, categoria: { select: { nome: true } } },
      orderBy: [{ contraparte: 'asc' }, { vencimento: 'asc' }, { id: 'asc' }],
      take: MAX_LINHAS + 1,
    }),
    // Base da taxa: tudo que já deveria ter sido recebido (vencimento antes de hoje), pago ou não.
    prisma.account.aggregate({ where: whereExigivel(base, hoje), _sum: { valor: true } }),
  ]);
  if (vencidas.length > MAX_LINHAS) throw muitoGrande();

  let total = ZERO;
  let somaDias = 0;
  const porCliente = new Map<string, { nome: string; qtd: number; valor: Decimal; maiorAtraso: number }>();
  const porFaixa = FAIXAS_ATRASO.map((f) => ({ ...f, qtd: 0, valor: ZERO }));

  const titulos: LinhaRelatorio[] = vencidas.map((c) => {
    const atraso = diferencaEmDias(c.vencimento, hoje);
    total = total.plus(c.valor);
    somaDias += atraso;
    // Agrupa o cliente sem diferenciar maiúsculas/acentos ("Cliente Beta" = "cliente beta")
    const chave = normalizarTexto(c.contraparte);
    const cli = porCliente.get(chave) ?? { nome: c.contraparte, qtd: 0, valor: ZERO, maiorAtraso: 0 };
    cli.qtd += 1;
    cli.valor = cli.valor.plus(c.valor);
    cli.maiorAtraso = Math.max(cli.maiorAtraso, atraso);
    porCliente.set(chave, cli);
    const faixa = porFaixa.find((f) => atraso >= f.min && atraso <= f.max);
    if (faixa) {
      faixa.qtd += 1;
      faixa.valor = faixa.valor.plus(c.valor);
    }
    return {
      valores: {
        cliente: c.contraparte,
        descricao: c.descricao,
        categoria: c.categoria?.nome ?? null,
        vencimento: toIsoDate(c.vencimento),
        atraso,
        valor: dinheiro(c.valor),
      },
    };
  });

  const clientes = [...porCliente.values()].sort((a, b) => b.valor.comparedTo(a.valor) || a.nome.localeCompare(b.nome, 'pt-BR'));
  const qtd = vencidas.length;
  const baseTaxa = exigivel._sum.valor ?? ZERO;

  return {
    resumo: [
      { rotulo: 'Total vencido', valor: dinheiro(total), tipo: 'moeda' },
      { rotulo: 'Títulos vencidos', valor: qtd, tipo: 'inteiro' },
      { rotulo: 'Clientes inadimplentes', valor: clientes.length, tipo: 'inteiro' },
      { rotulo: 'Atraso médio (dias)', valor: qtd ? Math.round(somaDias / qtd) : null, tipo: 'inteiro' },
      { rotulo: 'Taxa de inadimplência', valor: percentual(total, baseTaxa), tipo: 'percentual' },
    ],
    secoes: [
      {
        titulo: 'Inadimplência por cliente',
        colunas: [
          { chave: 'cliente', titulo: 'Cliente', tipo: 'texto' },
          { chave: 'quantidade', titulo: 'Títulos', tipo: 'inteiro' },
          { chave: 'maiorAtraso', titulo: 'Maior atraso (dias)', tipo: 'inteiro' },
          { chave: 'valor', titulo: 'Valor vencido', tipo: 'moeda' },
          { chave: 'percentual', titulo: '% do total', tipo: 'percentual' },
        ],
        linhas: clientes.map((c) => ({
          valores: { cliente: c.nome, quantidade: c.qtd, maiorAtraso: c.maiorAtraso, valor: dinheiro(c.valor), percentual: percentual(c.valor, total) },
        })),
        total: { cliente: 'Total', quantidade: qtd, maiorAtraso: null, valor: dinheiro(total), percentual: total.isZero() ? null : 100 },
      },
      {
        titulo: 'Por faixa de atraso',
        colunas: [
          { chave: 'faixa', titulo: 'Atraso', tipo: 'texto' },
          { chave: 'quantidade', titulo: 'Títulos', tipo: 'inteiro' },
          { chave: 'valor', titulo: 'Valor vencido', tipo: 'moeda' },
          { chave: 'percentual', titulo: '% do total', tipo: 'percentual' },
        ],
        linhas: porFaixa.map((f) => ({
          valores: { faixa: f.rotulo, quantidade: f.qtd, valor: dinheiro(f.valor), percentual: percentual(f.valor, total) },
        })),
        total: { faixa: 'Total', quantidade: qtd, valor: dinheiro(total), percentual: total.isZero() ? null : 100 },
      },
      {
        titulo: 'Títulos vencidos',
        colunas: [
          { chave: 'cliente', titulo: 'Cliente', tipo: 'texto' },
          { chave: 'descricao', titulo: 'Descrição', tipo: 'texto' },
          { chave: 'categoria', titulo: 'Categoria', tipo: 'texto' },
          { chave: 'vencimento', titulo: 'Vencimento', tipo: 'data' },
          { chave: 'atraso', titulo: 'Dias de atraso', tipo: 'inteiro' },
          { chave: 'valor', titulo: 'Valor', tipo: 'moeda' },
        ],
        linhas: titulos,
        total: { cliente: 'Total', valor: dinheiro(total) },
      },
    ],
    notas: [
      `Contas a receber não recebidas com vencimento anterior a ${formatarData(toIsoDate(hoje))} (data de referência) e dentro do período filtrado.`,
      'Taxa de inadimplência = total vencido / total das contas a receber do período com vencimento anterior à data de referência (recebidas ou não).',
    ],
  };
}

async function relatorioProjecao(hoje: Date): Promise<Corpo> {
  const proj = await projetar(hoje, DIAS_PROJECAO_RELATORIO);

  const marcos: LinhaRelatorio[] = MARCOS_PROJECAO.map((dias) => {
    let entradas = ZERO;
    let saidas = ZERO;
    for (const ponto of proj.serie.slice(0, dias + 1)) {
      entradas = entradas.plus(ponto.entradas);
      saidas = saidas.plus(ponto.saidas);
    }
    const ponto = proj.serie[dias];
    return {
      valores: {
        horizonte: `${dias} dias`,
        data: ponto?.data ?? toIsoDate(somarDias(hoje, dias)),
        saldoAtual: proj.saldoAtual,
        aReceber: dinheiro(entradas),
        aPagar: dinheiro(saidas),
        saldoProjetado: ponto?.saldo ?? proj.saldoProjetado,
      },
    };
  });

  const comMovimento = proj.serie.filter((d) => !new Prisma.Decimal(d.entradas).isZero() || !new Prisma.Decimal(d.saidas).isZero());

  return {
    resumo: [
      { rotulo: 'Saldo atual', valor: proj.saldoAtual, tipo: 'moeda' },
      { rotulo: `A receber (${proj.aReceber.quantidade})`, valor: proj.aReceber.valor, tipo: 'moeda' },
      { rotulo: `A pagar (${proj.aPagar.quantidade})`, valor: proj.aPagar.valor, tipo: 'moeda' },
      { rotulo: `Saldo projetado em ${formatarData(proj.ate)}`, valor: proj.saldoProjetado, tipo: 'moeda' },
    ],
    secoes: [
      {
        titulo: 'Saldo projetado por horizonte',
        colunas: [
          { chave: 'horizonte', titulo: 'Horizonte', tipo: 'texto' },
          { chave: 'data', titulo: 'Até', tipo: 'data' },
          { chave: 'saldoAtual', titulo: 'Saldo atual', tipo: 'moeda' },
          { chave: 'aReceber', titulo: 'A receber', tipo: 'moeda' },
          { chave: 'aPagar', titulo: 'A pagar', tipo: 'moeda' },
          { chave: 'saldoProjetado', titulo: 'Saldo projetado', tipo: 'moeda' },
        ],
        linhas: marcos,
        total: null,
      },
      {
        titulo: 'Movimentos previstos por dia',
        colunas: [
          { chave: 'data', titulo: 'Data', tipo: 'data' },
          { chave: 'entradas', titulo: 'A receber', tipo: 'moeda' },
          { chave: 'saidas', titulo: 'A pagar', tipo: 'moeda' },
          { chave: 'saldo', titulo: 'Saldo projetado', tipo: 'moeda' },
        ],
        linhas: comMovimento.map((d) => ({ valores: { data: d.data, entradas: d.entradas, saidas: d.saidas, saldo: d.saldo } })),
        total: { data: null, entradas: proj.aReceber.valor, saidas: proj.aPagar.valor, saldo: proj.saldoProjetado },
      },
    ],
    notas: [
      `Projeção simples a partir de ${formatarData(proj.de)}: saldo atual somado às contas a receber e subtraído das contas a pagar em aberto com vencimento até ${formatarData(proj.ate)}.`,
      `Contas já vencidas entram no primeiro dia (a receber vencidas: ${proj.vencidas.receber.quantidade}; a pagar vencidas: ${proj.vencidas.pagar.quantidade}). Transações com data futura e recorrências ainda não geradas não são consideradas.`,
    ],
  };
}

export async function montarRelatorio(q: FiltrosRelatorio, agora: Date = new Date()): Promise<RelatorioDados> {
  const hoje = hojeData(agora);
  const p = normalizarParametros(q, hoje);

  let categoriaNome: string | null = null;
  if (p.categoriaId) {
    const cat = await prisma.category.findUnique({ where: { id: p.categoriaId }, select: { nome: true, tipo: true } });
    if (!cat) throw erroCampo('categoriaId', 'Categoria não encontrada.');
    const esperado = TIPO_CATEGORIA_ESPERADO[p.tipo] ?? p.tipoMovimentacao;
    if (esperado && cat.tipo !== esperado) {
      throw erroCampo(
        'categoriaId',
        `A categoria “${cat.nome}” é de ${cat.tipo === TipoMovimentacao.RECEITA ? 'receita' : 'despesa'} e não se aplica a este relatório.`,
      );
    }
    categoriaNome = cat.nome;
  }

  let corpo: Corpo;
  switch (p.tipo) {
    case TipoRelatorio.RECEITAS:
      corpo = await relatorioTransacoes(p, TipoMovimentacao.RECEITA);
      break;
    case TipoRelatorio.DESPESAS:
      corpo = await relatorioTransacoes(p, TipoMovimentacao.DESPESA);
      break;
    case TipoRelatorio.FLUXO_CAIXA:
      corpo = await relatorioFluxoCaixa(p);
      break;
    case TipoRelatorio.CONTAS_PAGAR:
      corpo = await relatorioContas(p, TipoConta.PAGAR, hoje);
      break;
    case TipoRelatorio.CONTAS_RECEBER:
      corpo = await relatorioContas(p, TipoConta.RECEBER, hoje);
      break;
    case TipoRelatorio.CATEGORIAS:
      corpo = await relatorioCategorias(p);
      break;
    case TipoRelatorio.COMPARATIVO_MENSAL:
      corpo = await relatorioComparativo(p);
      break;
    case TipoRelatorio.DRE:
      corpo = await relatorioDre(p);
      break;
    case TipoRelatorio.INADIMPLENCIA:
      corpo = await relatorioInadimplencia(p, hoje);
      break;
    case TipoRelatorio.PROJECAO:
      corpo = await relatorioProjecao(hoje);
      break;
    default: {
      const exaustivo: never = p.tipo;
      throw AppError.badRequest(`Tipo de relatório desconhecido: ${String(exaustivo)}`);
    }
  }

  const nome = NOME_RELATORIO[p.tipo];
  const titulo =
    p.tipo === TipoRelatorio.PROJECAO
      ? `${nome} – ${DIAS_PROJECAO_RELATORIO} dias a partir de ${formatarData(p.de)}`
      : `${nome} – ${rotuloPeriodo(p.de, p.ate)}`;

  return {
    tipo: p.tipo,
    nome,
    titulo,
    periodo: { de: p.de, ate: p.ate },
    parametros: p,
    filtros: descreverFiltros(p, categoriaNome),
    ...corpo,
    hoje: toIsoDate(hoje),
    geradoEm: agora.toISOString(),
  };
}

function descreverFiltros(p: ParametrosRelatorio, categoriaNome: string | null): FiltroLegivel[] {
  const aplica = FILTROS_APLICAVEIS[p.tipo];
  const filtros: FiltroLegivel[] = [{ rotulo: 'Período', valor: `${formatarData(p.de)} a ${formatarData(p.ate)}` }];
  if (aplica.tipoMovimentacao) {
    filtros.push({
      rotulo: 'Tipo de movimentação',
      valor: p.tipoMovimentacao ? (p.tipoMovimentacao === TipoMovimentacao.RECEITA ? 'Receitas' : 'Despesas') : 'Receitas e despesas',
    });
  }
  if (aplica.categoria) filtros.push({ rotulo: 'Categoria', valor: categoriaNome ?? 'Todas' });
  if (aplica.contraparte) {
    const rotulo =
      p.tipo === TipoRelatorio.CONTAS_PAGAR || p.tipo === TipoRelatorio.DESPESAS
        ? 'Fornecedor'
        : p.tipo === TipoRelatorio.RECEITAS || p.tipo === TipoRelatorio.CONTAS_RECEBER || p.tipo === TipoRelatorio.INADIMPLENCIA
          ? 'Cliente'
          : 'Cliente/fornecedor';
    filtros.push({ rotulo, valor: p.contraparte ? `contém “${p.contraparte}”` : 'Todos' });
  }
  if (aplica.status) filtros.push({ rotulo: 'Status', valor: p.status ? ROTULO_STATUS_FILTRO[p.status] : 'Todos' });
  return filtros;
}
