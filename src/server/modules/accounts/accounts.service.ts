import {
  AcaoAuditoria,
  Prisma,
  StatusConta,
  TipoConta,
  TipoMovimentacao,
  type FormaPagamento,
  type Periodicidade,
} from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { AppError } from '../../errors/AppError';
import { toIsoDate } from '../../lib/schemas';
import { filtroBuscaNormalizada } from '../../lib/busca';
import { diferencaEmDias, hojeData, proximoVencimento, somarDias } from '../../lib/datas';
import type { AuthUser } from '../../types/express';
import { registrarAuditoria, type AuditContext } from '../audit/audit.service';
import { valorDaBusca } from '../transactions/transactions.service';
import type { BaixaInput, ContaInput, ListarContasQuery, StatusFiltro } from './accounts.schemas';

// VENCIDO não é gravado: é calculado na leitura (não pago e vencimento < hoje em São Paulo).

const ENTIDADE = 'Account';
const ENTIDADE_TRANSACAO = 'Transaction';

const TIPO_TRANSACAO: Record<TipoConta, TipoMovimentacao> = {
  PAGAR: TipoMovimentacao.DESPESA,
  RECEBER: TipoMovimentacao.RECEITA,
};

const ROTULO_TIPO: Record<TipoConta, string> = { PAGAR: 'a pagar', RECEBER: 'a receber' };

const JANELA_RESUMO_DIAS = 7;
const LIMITE_ALERTAS = 50;

// VENCIDO gravado por versões antigas também conta como aberto.
const NAO_PAGA: Prisma.AccountWhereInput = { status: { not: StatusConta.PAGO } };

const contaInclude = {
  categoria: { select: { id: true, nome: true, tipo: true, ativa: true } },
  transacao: { select: { id: true, valor: true, data: true, formaPagamento: true } },
  criadoPor: { select: { id: true, nome: true } },
  recorrenciaProxima: { select: { id: true, vencimento: true, excluidoEm: true } },
} satisfies Prisma.AccountInclude;

type ContaComRelacoes = Prisma.AccountGetPayload<{ include: typeof contaInclude }>;

export interface ContaDto {
  id: number;
  tipo: TipoConta;
  descricao: string;
  contraparte: string;
  valor: string;
  vencimento: string;
  status: StatusConta;
  diasParaVencer: number | null;
  categoria: { id: number; nome: string; tipo: TipoMovimentacao; ativa: boolean } | null;
  recorrente: boolean;
  periodicidade: Periodicidade | null;
  observacoes: string | null;
  pagamento: { data: string; valor: string; formaPagamento: FormaPagamento | null; transacaoId: number | null } | null;
  recorrenciaOrigemId: number | null;
  proximaOcorrencia: { id: number; vencimento: string } | null;
  criadoPor: { id: number; nome: string };
  criadoEm: string;
  atualizadoEm: string;
}

export function statusEfetivo(conta: { status: StatusConta; vencimento: Date }, hoje: Date): StatusConta {
  if (conta.status === StatusConta.PAGO) return StatusConta.PAGO;
  return conta.vencimento.getTime() < hoje.getTime() ? StatusConta.VENCIDO : StatusConta.PENDENTE;
}

function toDto(c: ContaComRelacoes, hoje: Date): ContaDto {
  const status = statusEfetivo(c, hoje);
  const pago = status === StatusConta.PAGO;
  const proxima = c.recorrenciaProxima && !c.recorrenciaProxima.excluidoEm ? c.recorrenciaProxima : null;
  return {
    id: c.id,
    tipo: c.tipo,
    descricao: c.descricao,
    contraparte: c.contraparte,
    valor: c.valor.toFixed(2),
    vencimento: toIsoDate(c.vencimento),
    status,
    diasParaVencer: pago ? null : diferencaEmDias(hoje, c.vencimento),
    categoria: c.categoria,
    recorrente: c.recorrente,
    periodicidade: c.periodicidade,
    observacoes: c.observacoes,
    pagamento: pago
      ? {
          data: toIsoDate(c.pagoEm ?? c.transacao?.data ?? c.vencimento),
          valor: (c.transacao?.valor ?? c.valor).toFixed(2),
          formaPagamento: c.transacao?.formaPagamento ?? null,
          transacaoId: c.transacaoId,
        }
      : null,
    recorrenciaOrigemId: c.recorrenciaOrigemId,
    proximaOcorrencia: proxima ? { id: proxima.id, vencimento: toIsoDate(proxima.vencimento) } : null,
    criadoPor: c.criadoPor,
    criadoEm: c.criadoEm.toISOString(),
    atualizadoEm: c.atualizadoEm.toISOString(),
  };
}

function snapshot(c: ContaComRelacoes): Prisma.InputJsonObject {
  return {
    id: c.id,
    tipo: c.tipo,
    descricao: c.descricao,
    contraparte: c.contraparte,
    valor: c.valor.toFixed(2),
    vencimento: toIsoDate(c.vencimento),
    status: c.status,
    categoriaId: c.categoriaId,
    categoria: c.categoria?.nome ?? null,
    recorrente: c.recorrente,
    periodicidade: c.periodicidade,
    observacoes: c.observacoes,
    pagoEm: c.pagoEm ? toIsoDate(c.pagoEm) : null,
    transacaoId: c.transacaoId,
    recorrenciaOrigemId: c.recorrenciaOrigemId,
    excluidoEm: c.excluidoEm ? c.excluidoEm.toISOString() : null,
  };
}

function snapshotTransacao(t: {
  id: number;
  tipo: TipoMovimentacao;
  valor: Prisma.Decimal;
  data: Date;
  descricao: string;
  categoriaId: number;
  formaPagamento: FormaPagamento | null;
  observacoes: string | null;
  excluidoEm: Date | null;
}): Prisma.InputJsonObject {
  return {
    id: t.id,
    tipo: t.tipo,
    valor: t.valor.toFixed(2),
    data: toIsoDate(t.data),
    descricao: t.descricao,
    categoriaId: t.categoriaId,
    formaPagamento: t.formaPagamento,
    observacoes: t.observacoes,
    excluidoEm: t.excluidoEm ? t.excluidoEm.toISOString() : null,
  };
}

const naoEncontrada = () => AppError.notFound('Conta não encontrada.');

function erroCampo(campo: string, mensagem: string): AppError {
  return AppError.badRequest(mensagem, [{ campo, mensagem }]);
}

const contaPaga = (mensagem: string) => new AppError(409, 'ACCOUNT_PAID', mensagem);

function autorAuditoria(autor: AuthUser) {
  return { usuarioId: autor.id, usuarioEmail: autor.email };
}

function rotuloConta(id: number, tipo: TipoConta): string {
  return `Conta ${ROTULO_TIPO[tipo]} #${id}`;
}

export function filtroStatus(status: StatusFiltro | undefined, hoje: Date): Prisma.AccountWhereInput {
  switch (status) {
    case 'PAGO':
      return { status: StatusConta.PAGO };
    case 'ABERTO':
      return NAO_PAGA;
    case 'VENCIDO':
      return { ...NAO_PAGA, vencimento: { lt: hoje } };
    case 'PENDENTE':
      return { ...NAO_PAGA, vencimento: { gte: hoje } };
    default:
      return {};
  }
}

function filtroBase(q: ListarContasQuery, comPeriodo: boolean): Prisma.AccountWhereInput {
  const where: Prisma.AccountWhereInput = { excluidoEm: null };
  if (q.tipo) where.tipo = q.tipo;
  if (q.categoriaId) where.categoriaId = q.categoriaId;
  if (comPeriodo && (q.de || q.ate)) {
    where.vencimento = { ...(q.de ? { gte: q.de } : {}), ...(q.ate ? { lte: q.ate } : {}) };
  }
  if (q.busca) {
    const valor = valorDaBusca(q.busca);
    where.OR = [
      { descricao: { contains: q.busca, mode: 'insensitive' } },
      { contraparte: { contains: q.busca, mode: 'insensitive' } },
      filtroBuscaNormalizada(q.busca),
      ...(valor ? [{ valor }] : []),
    ];
  }
  return where;
}

function montarOrdenacao(q: ListarContasQuery): Prisma.AccountOrderByWithRelationInput[] {
  const ordem = q.ordem;
  switch (q.ordenarPor) {
    case 'vencimento':
      return [{ vencimento: ordem }, { id: ordem }];
    case 'valor':
      return [{ valor: ordem }, { vencimento: 'asc' }, { id: 'asc' }];
    case 'descricao':
      return [{ descricao: ordem }, { vencimento: 'asc' }, { id: 'asc' }];
    case 'contraparte':
      return [{ contraparte: ordem }, { vencimento: 'asc' }, { id: 'asc' }];
    default:
      // Em aberto primeiro (enum: PENDENTE < PAGO), por vencimento; pagas pela data de pagamento mais recente.
      return [{ status: 'asc' }, { pagoEm: { sort: 'desc', nulls: 'first' } }, { vencimento: 'asc' }, { id: 'asc' }];
  }
}

export interface Agregado {
  quantidade: number;
  valor: string;
}

export interface ResumoContasDto {
  emAberto: Agregado;
  vencidas: Agregado;
  aVencer7Dias: Agregado;
  pagas: Agregado;
}

export interface ListaContasDto {
  itens: ContaDto[];
  pagina: number;
  porPagina: number;
  total: number;
  totalPaginas: number;
  hoje: string;
  resumo: ResumoContasDto;
}

function agregado(r: { _count: { _all: number }; _sum: { valor: Prisma.Decimal | null } }): Agregado {
  return { quantidade: r._count._all, valor: (r._sum.valor ?? new Prisma.Decimal(0)).toFixed(2) };
}

export async function listarContas(q: ListarContasQuery): Promise<ListaContasDto> {
  const hoje = hojeData();
  const base = filtroBase(q, true);
  const where: Prisma.AccountWhereInput = { AND: [base, filtroStatus(q.status, hoje)] };

  const pagasWhere: Prisma.AccountWhereInput = {
    AND: [
      filtroBase(q, false),
      { status: StatusConta.PAGO },
      ...(q.de || q.ate ? [{ pagoEm: { ...(q.de ? { gte: q.de } : {}), ...(q.ate ? { lte: q.ate } : {}) } }] : []),
    ],
  };

  const contar = (extra: Prisma.AccountWhereInput) =>
    prisma.account.aggregate({ where: { AND: [base, extra] }, _count: { _all: true }, _sum: { valor: true } });

  const [itens, total, emAberto, vencidas, aVencer, pagas] = await Promise.all([
    prisma.account.findMany({
      where,
      include: contaInclude,
      orderBy: montarOrdenacao(q),
      skip: (q.pagina - 1) * q.porPagina,
      take: q.porPagina,
    }),
    prisma.account.count({ where }),
    contar(NAO_PAGA),
    contar({ ...NAO_PAGA, vencimento: { lt: hoje } }),
    contar({ ...NAO_PAGA, vencimento: { gte: hoje, lte: somarDias(hoje, JANELA_RESUMO_DIAS) } }),
    // Valor efetivamente pago = soma das transações geradas nas baixas
    prisma.transaction.aggregate({
      where: { excluidoEm: null, contaOrigem: { is: pagasWhere } },
      _count: { _all: true },
      _sum: { valor: true },
    }),
  ]);

  return {
    itens: itens.map((c) => toDto(c, hoje)),
    pagina: q.pagina,
    porPagina: q.porPagina,
    total,
    totalPaginas: Math.max(1, Math.ceil(total / q.porPagina)),
    hoje: toIsoDate(hoje),
    resumo: {
      emAberto: agregado(emAberto),
      vencidas: agregado(vencidas),
      aVencer7Dias: agregado(aVencer),
      pagas: agregado(pagas),
    },
  };
}

export async function obterConta(id: number): Promise<ContaDto> {
  const c = await prisma.account.findFirst({ where: { id, excluidoEm: null }, include: contaInclude });
  if (!c) throw naoEncontrada();
  return toDto(c, hojeData());
}

export interface AlertaItemDto {
  id: number;
  tipo: TipoConta;
  descricao: string;
  contraparte: string;
  valor: string;
  vencimento: string;
  diasParaVencer: number;
}

export interface GrupoAlertaDto extends Agregado {
  itens: AlertaItemDto[];
}

export interface AlertasDto {
  hoje: string;
  dias: number;
  total: number;
  vencidas: GrupoAlertaDto;
  aVencer: GrupoAlertaDto;
}

const alertaSelect = {
  id: true,
  tipo: true,
  descricao: true,
  contraparte: true,
  valor: true,
  vencimento: true,
} satisfies Prisma.AccountSelect;

export async function alertasDeVencimento(dias: number): Promise<AlertasDto> {
  const hoje = hojeData();
  const vencidasWhere: Prisma.AccountWhereInput = { excluidoEm: null, ...NAO_PAGA, vencimento: { lt: hoje } };
  const aVencerWhere: Prisma.AccountWhereInput = {
    excluidoEm: null,
    ...NAO_PAGA,
    vencimento: { gte: hoje, lte: somarDias(hoje, dias) },
  };

  const grupo = async (where: Prisma.AccountWhereInput): Promise<GrupoAlertaDto> => {
    const [itens, soma] = await Promise.all([
      prisma.account.findMany({ where, select: alertaSelect, orderBy: [{ vencimento: 'asc' }, { id: 'asc' }], take: LIMITE_ALERTAS }),
      prisma.account.aggregate({ where, _count: { _all: true }, _sum: { valor: true } }),
    ]);
    return {
      ...agregado(soma),
      itens: itens.map((c) => ({
        id: c.id,
        tipo: c.tipo,
        descricao: c.descricao,
        contraparte: c.contraparte,
        valor: c.valor.toFixed(2),
        vencimento: toIsoDate(c.vencimento),
        diasParaVencer: diferencaEmDias(hoje, c.vencimento),
      })),
    };
  };

  const [vencidas, aVencer] = await Promise.all([grupo(vencidasWhere), grupo(aVencerWhere)]);
  return { hoje: toIsoDate(hoje), dias, total: vencidas.quantidade + aVencer.quantidade, vencidas, aVencer };
}

export interface ResumoAbertoDto {
  emAberto: Agregado;
  vencidas: Agregado;
  aVencer7Dias: Agregado;
  proxima: AlertaItemDto | null;
}

export async function resumoContasEmAberto(tipo: TipoConta, hoje: Date = hojeData()): Promise<ResumoAbertoDto> {
  const base: Prisma.AccountWhereInput = { excluidoEm: null, tipo };
  const somar = (...extra: Prisma.AccountWhereInput[]) =>
    prisma.account.aggregate({ where: { AND: [base, ...extra] }, _count: { _all: true }, _sum: { valor: true } });

  const [emAberto, vencidas, aVencer, proxima] = await Promise.all([
    somar(filtroStatus('ABERTO', hoje)),
    somar(filtroStatus('VENCIDO', hoje)),
    somar(filtroStatus('PENDENTE', hoje), { vencimento: { lte: somarDias(hoje, JANELA_RESUMO_DIAS) } }),
    prisma.account.findFirst({
      where: { AND: [base, filtroStatus('PENDENTE', hoje)] },
      select: alertaSelect,
      orderBy: [{ vencimento: 'asc' }, { id: 'asc' }],
    }),
  ]);

  return {
    emAberto: agregado(emAberto),
    vencidas: agregado(vencidas),
    aVencer7Dias: agregado(aVencer),
    proxima: proxima
      ? {
          id: proxima.id,
          tipo: proxima.tipo,
          descricao: proxima.descricao,
          contraparte: proxima.contraparte,
          valor: proxima.valor.toFixed(2),
          vencimento: toIsoDate(proxima.vencimento),
          diasParaVencer: diferencaEmDias(hoje, proxima.vencimento),
        }
      : null,
  };
}

export interface AbertoPorVencimento {
  tipo: TipoConta;
  vencimento: Date;
  quantidade: number;
  valor: Prisma.Decimal;
}

export async function contasEmAbertoPorVencimento(ate: Date, hoje: Date = hojeData()): Promise<AbertoPorVencimento[]> {
  const grupos = await prisma.account.groupBy({
    by: ['tipo', 'vencimento'],
    where: { AND: [{ excluidoEm: null }, filtroStatus('ABERTO', hoje), { vencimento: { lte: ate } }] },
    _count: { _all: true },
    _sum: { valor: true },
    orderBy: [{ vencimento: 'asc' }, { tipo: 'asc' }],
  });
  return grupos.map((g) => ({
    tipo: g.tipo,
    vencimento: g.vencimento,
    quantidade: g._count._all,
    valor: g._sum.valor ?? new Prisma.Decimal(0),
  }));
}

// Permite manter a categoria atual da conta mesmo que já desativada.
async function validarCategoria(
  tx: Prisma.TransactionClient,
  tipo: TipoConta,
  categoriaId: number,
  categoriaAtualId?: number | null,
): Promise<void> {
  const categoria = await tx.category.findUnique({ where: { id: categoriaId } });
  if (!categoria) throw erroCampo('categoriaId', 'Categoria não encontrada.');
  if (categoria.tipo !== TIPO_TRANSACAO[tipo]) {
    throw erroCampo(
      'categoriaId',
      tipo === TipoConta.PAGAR
        ? `A categoria “${categoria.nome}” é de receita. Contas a pagar usam categorias de despesa.`
        : `A categoria “${categoria.nome}” é de despesa. Contas a receber usam categorias de receita.`,
    );
  }
  if (!categoria.ativa && categoria.id !== categoriaAtualId) {
    throw erroCampo('categoriaId', `A categoria “${categoria.nome}” está desativada.`);
  }
}

export async function criarConta(input: ContaInput, autor: AuthUser, ctx: AuditContext): Promise<ContaDto> {
  return prisma.$transaction(async (tx) => {
    await validarCategoria(tx, input.tipo, input.categoriaId);

    const criada = await tx.account.create({
      data: {
        tipo: input.tipo,
        descricao: input.descricao,
        contraparte: input.contraparte,
        valor: input.valor,
        vencimento: input.vencimento,
        categoriaId: input.categoriaId,
        recorrente: input.recorrente,
        periodicidade: input.periodicidade,
        diaRecorrencia: input.recorrente ? input.vencimento.getUTCDate() : null,
        observacoes: input.observacoes,
        criadoPorId: autor.id,
      },
      include: contaInclude,
    });

    await registrarAuditoria(
      {
        acao: AcaoAuditoria.CRIACAO,
        entidade: ENTIDADE,
        entidadeId: criada.id,
        descricao: rotuloConta(criada.id, criada.tipo),
        ...autorAuditoria(autor),
        dadosDepois: snapshot(criada),
      },
      ctx,
      tx,
    );

    return toDto(criada, hojeData());
  });
}

// Conta paga: só as observações mudam (os demais campos já originaram uma transação).
export async function atualizarConta(id: number, input: ContaInput, autor: AuthUser, ctx: AuditContext): Promise<ContaDto> {
  return prisma.$transaction(async (tx) => {
    const antes = await tx.account.findFirst({ where: { id, excluidoEm: null }, include: contaInclude });
    if (!antes) throw naoEncontrada();

    if (antes.status === StatusConta.PAGO) {
      const mudouAlemDeObservacoes =
        input.tipo !== antes.tipo ||
        input.descricao !== antes.descricao ||
        input.contraparte !== antes.contraparte ||
        !input.valor.equals(antes.valor) ||
        input.vencimento.getTime() !== antes.vencimento.getTime() ||
        input.categoriaId !== antes.categoriaId ||
        input.recorrente !== antes.recorrente ||
        (input.periodicidade ?? null) !== (antes.periodicidade ?? null);
      if (mudouAlemDeObservacoes) {
        throw contaPaga(
          'Esta conta já foi baixada: só as observações podem ser alteradas. Para corrigir os demais dados, estorne o pagamento primeiro.',
        );
      }
    } else {
      await validarCategoria(tx, input.tipo, input.categoriaId, antes.categoriaId);
    }

    const diaRecorrencia = !input.recorrente
      ? null
      : antes.diaRecorrencia && input.vencimento.getTime() === antes.vencimento.getTime()
        ? antes.diaRecorrencia
        : input.vencimento.getUTCDate();

    const data: Prisma.AccountUncheckedUpdateManyInput =
      antes.status === StatusConta.PAGO
        ? { observacoes: input.observacoes }
        : {
            tipo: input.tipo,
            descricao: input.descricao,
            contraparte: input.contraparte,
            valor: input.valor,
            vencimento: input.vencimento,
            categoriaId: input.categoriaId,
            recorrente: input.recorrente,
            periodicidade: input.periodicidade,
            diaRecorrencia,
            observacoes: input.observacoes,
          };

    // Condição no status gravado: se a conta foi baixada/estornada em paralelo, não sobrescreve.
    const { count } = await tx.account.updateMany({ where: { id, excluidoEm: null, status: antes.status }, data });
    if (count === 0) throw AppError.conflict('A conta foi alterada por outra operação. Recarregue e tente novamente.');

    const depois = await tx.account.findUniqueOrThrow({ where: { id }, include: contaInclude });

    await registrarAuditoria(
      {
        acao: AcaoAuditoria.EDICAO,
        entidade: ENTIDADE,
        entidadeId: id,
        descricao: rotuloConta(id, depois.tipo),
        ...autorAuditoria(autor),
        dadosAntes: snapshot(antes),
        dadosDepois: snapshot(depois),
      },
      ctx,
      tx,
    );

    return toDto(depois, hojeData());
  });
}

export async function excluirConta(id: number, autor: AuthUser, ctx: AuditContext): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const antes = await tx.account.findFirst({ where: { id, excluidoEm: null }, include: contaInclude });
    if (!antes) throw naoEncontrada();
    if (antes.status === StatusConta.PAGO) {
      throw contaPaga('Conta já baixada não pode ser excluída. Estorne o pagamento antes de excluir.');
    }

    const { count } = await tx.account.updateMany({
      where: { id, excluidoEm: null, ...NAO_PAGA },
      data: { excluidoEm: new Date() },
    });
    if (count === 0) throw AppError.conflict('A conta foi alterada por outra operação. Recarregue e tente novamente.');

    const depois = await tx.account.findUniqueOrThrow({ where: { id }, include: contaInclude });

    await registrarAuditoria(
      {
        acao: AcaoAuditoria.EXCLUSAO,
        entidade: ENTIDADE,
        entidadeId: id,
        descricao: rotuloConta(id, antes.tipo),
        ...autorAuditoria(autor),
        dadosAntes: snapshot(antes),
        dadosDepois: snapshot(depois),
      },
      ctx,
      tx,
    );
  });
}

// recorrenciaOrigemId é único: estorno + nova baixa ou requisições simultâneas não criam duplicatas.
async function gerarProximaOcorrencia(
  tx: Prisma.TransactionClient,
  conta: ContaComRelacoes,
  autor: AuthUser,
  ctx: AuditContext,
): Promise<ContaComRelacoes | null> {
  if (!conta.recorrente || !conta.periodicidade) return null;

  const existente = await tx.account.findUnique({ where: { recorrenciaOrigemId: conta.id }, select: { id: true } });
  if (existente) return null;

  const diaBase = conta.diaRecorrencia ?? conta.vencimento.getUTCDate();
  const vencimento = proximoVencimento(conta.vencimento, conta.periodicidade, diaBase);
  if (vencimento.getUTCFullYear() > 2100) return null;

  const nova = await tx.account.create({
    data: {
      tipo: conta.tipo,
      descricao: conta.descricao,
      contraparte: conta.contraparte,
      valor: conta.valor,
      vencimento,
      categoriaId: conta.categoriaId,
      recorrente: true,
      periodicidade: conta.periodicidade,
      diaRecorrencia: diaBase,
      observacoes: conta.observacoes,
      recorrenciaOrigemId: conta.id,
      criadoPorId: autor.id,
    },
    include: contaInclude,
  });

  await registrarAuditoria(
    {
      acao: AcaoAuditoria.CRIACAO,
      entidade: ENTIDADE,
      entidadeId: nova.id,
      descricao: `${rotuloConta(nova.id, nova.tipo)} (recorrência da #${conta.id})`,
      ...autorAuditoria(autor),
      dadosDepois: snapshot(nova),
    },
    ctx,
    tx,
  );

  return nova;
}

export interface BaixaDto {
  conta: ContaDto;
  proximaOcorrencia: ContaDto | null;
}

export async function baixarConta(id: number, input: BaixaInput, autor: AuthUser, ctx: AuditContext): Promise<BaixaDto> {
  return prisma.$transaction(async (tx) => {
    const hoje = hojeData();
    if (input.dataPagamento.getTime() > hoje.getTime()) {
      throw erroCampo('dataPagamento', 'A data do pagamento não pode ser futura.');
    }

    const antes = await tx.account.findFirst({ where: { id, excluidoEm: null }, include: contaInclude });
    if (!antes) throw naoEncontrada();
    if (antes.status === StatusConta.PAGO) {
      throw new AppError(
        409,
        'ACCOUNT_ALREADY_PAID',
        antes.tipo === TipoConta.PAGAR ? 'Esta conta já está paga.' : 'Esta conta já foi recebida.',
      );
    }
    if (!antes.categoria) {
      throw new AppError(409, 'ACCOUNT_WITHOUT_CATEGORY', 'Defina a categoria da conta (Editar) antes de registrar o pagamento.');
    }
    const tipoTransacao = TIPO_TRANSACAO[antes.tipo];
    if (antes.categoria.tipo !== tipoTransacao) {
      throw new AppError(409, 'ACCOUNT_CATEGORY_MISMATCH', 'A categoria da conta não corresponde ao tipo. Edite a conta e escolha outra categoria.');
    }

    const descricao = `${antes.descricao} – ${antes.contraparte}`.slice(0, 255);
    const transacao = await tx.transaction.create({
      data: {
        tipo: tipoTransacao,
        valor: input.valorPago,
        data: input.dataPagamento,
        descricao,
        categoriaId: antes.categoria.id,
        regraId: null,
        formaPagamento: input.formaPagamento,
        observacoes: input.observacoes ?? `Baixa da conta #${id}`,
        criadoPorId: autor.id,
      },
    });

    // A condição (não paga e sem transação) garante uma única baixa mesmo com requisições simultâneas.
    const { count } = await tx.account.updateMany({
      where: { id, excluidoEm: null, ...NAO_PAGA, transacaoId: null },
      data: { status: StatusConta.PAGO, pagoEm: input.dataPagamento, transacaoId: transacao.id },
    });
    if (count === 0) throw new AppError(409, 'ACCOUNT_ALREADY_PAID', 'Esta conta já foi baixada por outra operação.');

    await registrarAuditoria(
      {
        acao: AcaoAuditoria.CRIACAO,
        entidade: ENTIDADE_TRANSACAO,
        entidadeId: transacao.id,
        descricao: `Transação #${transacao.id} (baixa da conta #${id})`,
        ...autorAuditoria(autor),
        dadosDepois: { ...snapshotTransacao(transacao), categoria: antes.categoria.nome, contaId: id },
      },
      ctx,
      tx,
    );

    const depois = await tx.account.findUniqueOrThrow({ where: { id }, include: contaInclude });

    await registrarAuditoria(
      {
        acao: AcaoAuditoria.BAIXA,
        entidade: ENTIDADE,
        entidadeId: id,
        descricao: rotuloConta(id, antes.tipo),
        ...autorAuditoria(autor),
        dadosAntes: snapshot(antes),
        dadosDepois: { ...snapshot(depois), valorPago: input.valorPago.toFixed(2), formaPagamento: input.formaPagamento },
      },
      ctx,
      tx,
    );

    const proxima = await gerarProximaOcorrencia(tx, depois, autor, ctx);
    const final = proxima ? await tx.account.findUniqueOrThrow({ where: { id }, include: contaInclude }) : depois;

    return { conta: toDto(final, hoje), proximaOcorrencia: proxima ? toDto(proxima, hoje) : null };
  });
}

// A próxima ocorrência já gerada é mantida (e não será duplicada numa nova baixa).
export async function estornarConta(id: number, autor: AuthUser, ctx: AuditContext): Promise<ContaDto> {
  return prisma.$transaction(async (tx) => {
    const antes = await tx.account.findFirst({ where: { id, excluidoEm: null }, include: contaInclude });
    if (!antes) throw naoEncontrada();
    if (antes.status !== StatusConta.PAGO) {
      throw new AppError(409, 'ACCOUNT_NOT_PAID', 'Só é possível estornar uma conta já paga ou recebida.');
    }

    const { count } = await tx.account.updateMany({
      where: { id, excluidoEm: null, status: StatusConta.PAGO, transacaoId: antes.transacaoId },
      data: { status: StatusConta.PENDENTE, pagoEm: null, transacaoId: null },
    });
    if (count === 0) throw AppError.conflict('A conta foi alterada por outra operação. Recarregue e tente novamente.');

    if (antes.transacaoId) {
      const transacaoAntes = await tx.transaction.findUnique({ where: { id: antes.transacaoId } });
      if (transacaoAntes && !transacaoAntes.excluidoEm) {
        const transacaoDepois = await tx.transaction.update({
          where: { id: transacaoAntes.id },
          data: { excluidoEm: new Date() },
        });
        await registrarAuditoria(
          {
            acao: AcaoAuditoria.EXCLUSAO,
            entidade: ENTIDADE_TRANSACAO,
            entidadeId: transacaoAntes.id,
            descricao: `Transação #${transacaoAntes.id} (estorno da conta #${id})`,
            ...autorAuditoria(autor),
            dadosAntes: { ...snapshotTransacao(transacaoAntes), contaId: id },
            dadosDepois: { ...snapshotTransacao(transacaoDepois), contaId: id },
          },
          ctx,
          tx,
        );
      }
    }

    const depois = await tx.account.findUniqueOrThrow({ where: { id }, include: contaInclude });

    await registrarAuditoria(
      {
        acao: AcaoAuditoria.ESTORNO,
        entidade: ENTIDADE,
        entidadeId: id,
        descricao: rotuloConta(id, antes.tipo),
        ...autorAuditoria(autor),
        dadosAntes: snapshot(antes),
        dadosDepois: snapshot(depois),
      },
      ctx,
      tx,
    );

    return toDto(depois, hojeData());
  });
}
