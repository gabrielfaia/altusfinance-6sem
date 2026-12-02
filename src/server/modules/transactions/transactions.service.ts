import { AcaoAuditoria, Prisma, TipoMovimentacao, type FormaPagamento, type TipoConta } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { AppError } from '../../errors/AppError';
import { toIsoDate } from '../../lib/schemas';
import { filtroBuscaNormalizada } from '../../lib/busca';
import type { AuthUser } from '../../types/express';
import { registrarAuditoria, type AuditContext } from '../audit/audit.service';
import { sugerirCategoria } from '../categories/categorization.service';
import type { ListarTransacoesQuery, TransacaoInput } from './transactions.schemas';

const ENTIDADE = 'Transaction';

const transacaoInclude = {
  categoria: { select: { id: true, nome: true, tipo: true } },
  regra: { select: { id: true, palavraChave: true } },
  criadoPor: { select: { id: true, nome: true } },
  contaOrigem: { select: { id: true, tipo: true } },
} satisfies Prisma.TransactionInclude;

type TransacaoComRelacoes = Prisma.TransactionGetPayload<{ include: typeof transacaoInclude }>;

export interface TransacaoDto {
  id: number;
  tipo: TipoMovimentacao;
  valor: string;
  data: string;
  descricao: string;
  categoria: { id: number; nome: string; tipo: TipoMovimentacao };
  formaPagamento: FormaPagamento | null;
  observacoes: string | null;
  regra: { id: number; palavraChave: string } | null;
  criadoPor: { id: number; nome: string };
  // Conta cuja baixa gerou esta transação: editar/excluir só pelo estorno
  conta: { id: number; tipo: TipoConta } | null;
  criadoEm: string;
  atualizadoEm: string;
}

function toDto(t: TransacaoComRelacoes): TransacaoDto {
  return {
    id: t.id,
    tipo: t.tipo,
    valor: t.valor.toFixed(2),
    data: toIsoDate(t.data),
    descricao: t.descricao,
    categoria: t.categoria,
    formaPagamento: t.formaPagamento,
    observacoes: t.observacoes,
    regra: t.regra,
    criadoPor: t.criadoPor,
    conta: t.contaOrigem,
    criadoEm: t.criadoEm.toISOString(),
    atualizadoEm: t.atualizadoEm.toISOString(),
  };
}

function snapshot(t: TransacaoComRelacoes): Prisma.InputJsonObject {
  return {
    id: t.id,
    tipo: t.tipo,
    valor: t.valor.toFixed(2),
    data: toIsoDate(t.data),
    descricao: t.descricao,
    categoriaId: t.categoriaId,
    categoria: t.categoria.nome,
    formaPagamento: t.formaPagamento,
    observacoes: t.observacoes,
    regraId: t.regraId,
    excluidoEm: t.excluidoEm ? t.excluidoEm.toISOString() : null,
  };
}

const naoEncontrada = () => AppError.notFound('Transação não encontrada.');

const vinculadaAConta = (contaId: number) =>
  new AppError(
    409,
    'TRANSACTION_FROM_ACCOUNT',
    `Esta transação foi gerada pela baixa da conta #${contaId}. Para alterá-la ou excluí-la, estorne o pagamento na tela Contas.`,
    { contaId },
  );

function erroCampo(campo: string, mensagem: string): AppError {
  return AppError.badRequest(mensagem, [{ campo, mensagem }]);
}

export interface ListaTransacoesDto {
  itens: TransacaoDto[];
  pagina: number;
  porPagina: number;
  total: number;
  totalPaginas: number;
  totais: { receitas: string; despesas: string; saldo: string };
}

export function valorDaBusca(busca: string): Prisma.Decimal | null {
  const s = busca.replace(/^r\$\s*/i, '').trim();
  let normalizado: string | null = null;
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) normalizado = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,12}(,\d{1,2})?$/.test(s)) normalizado = s.replace(',', '.');
  else if (/^\d{1,12}\.\d{1,2}$/.test(s)) normalizado = s;
  return normalizado ? new Prisma.Decimal(normalizado) : null;
}

function montarFiltro(q: ListarTransacoesQuery): Prisma.TransactionWhereInput {
  const where: Prisma.TransactionWhereInput = { excluidoEm: null };
  if (q.tipo) where.tipo = q.tipo;
  if (q.categoriaId) where.categoriaId = q.categoriaId;
  if (q.formaPagamento) where.formaPagamento = q.formaPagamento;
  if (q.de || q.ate) {
    where.data = { ...(q.de ? { gte: q.de } : {}), ...(q.ate ? { lte: q.ate } : {}) };
  }
  if (q.busca) {
    const valor = valorDaBusca(q.busca);
    where.OR = [
      { descricao: { contains: q.busca, mode: 'insensitive' } },
      filtroBuscaNormalizada(q.busca),
      ...(valor ? [{ valor }] : []),
    ];
  }
  return where;
}

function montarOrdenacao(q: ListarTransacoesQuery): Prisma.TransactionOrderByWithRelationInput[] {
  const ordem = q.ordem;
  const principal: Prisma.TransactionOrderByWithRelationInput =
    q.ordenarPor === 'valor'
      ? { valor: ordem }
      : q.ordenarPor === 'descricao'
        ? { descricao: ordem }
        : q.ordenarPor === 'criadoEm'
          ? { criadoEm: ordem }
          : { data: ordem };
  // Desempate estável para a paginação
  return [principal, { id: ordem }];
}

export async function listarTransacoes(q: ListarTransacoesQuery): Promise<ListaTransacoesDto> {
  const where = montarFiltro(q);

  const [itens, total, somas] = await Promise.all([
    prisma.transaction.findMany({
      where,
      include: transacaoInclude,
      orderBy: montarOrdenacao(q),
      skip: (q.pagina - 1) * q.porPagina,
      take: q.porPagina,
    }),
    prisma.transaction.count({ where }),
    prisma.transaction.groupBy({ by: ['tipo'], where, _sum: { valor: true } }),
  ]);

  const zero = new Prisma.Decimal(0);
  const soma = (tipo: TipoMovimentacao) => somas.find((s) => s.tipo === tipo)?._sum.valor ?? zero;
  const receitas = soma(TipoMovimentacao.RECEITA);
  const despesas = soma(TipoMovimentacao.DESPESA);

  return {
    itens: itens.map(toDto),
    pagina: q.pagina,
    porPagina: q.porPagina,
    total,
    totalPaginas: Math.max(1, Math.ceil(total / q.porPagina)),
    totais: {
      receitas: receitas.toFixed(2),
      despesas: despesas.toFixed(2),
      saldo: receitas.minus(despesas).toFixed(2),
    },
  };
}

export async function obterTransacao(id: number): Promise<TransacaoDto> {
  const t = await prisma.transaction.findFirst({ where: { id, excluidoEm: null }, include: transacaoInclude });
  if (!t) throw naoEncontrada();
  return toDto(t);
}

// regraId só quando a escolha coincide com a sugestão recalculada no servidor (não confia no cliente).
async function resolverCategoria(
  tx: Prisma.TransactionClient,
  input: TransacaoInput,
  categoriaAtualId?: number,
): Promise<{ categoriaId: number; regraId: number | null }> {
  const sugestao = await sugerirCategoria(input.descricao, input.tipo, tx);

  if (input.categoriaId === undefined || input.categoriaId === null) {
    if (!sugestao) {
      throw erroCampo('categoriaId', 'Selecione uma categoria. Nenhuma regra automática se aplica a esta descrição.');
    }
    return { categoriaId: sugestao.categoria.id, regraId: sugestao.regra.id };
  }

  const categoria = await tx.category.findUnique({ where: { id: input.categoriaId } });
  if (!categoria) throw erroCampo('categoriaId', 'Categoria não encontrada.');
  if (categoria.tipo !== input.tipo) {
    throw erroCampo(
      'categoriaId',
      `A categoria “${categoria.nome}” é de ${categoria.tipo === TipoMovimentacao.RECEITA ? 'receita' : 'despesa'}. Escolha uma categoria do mesmo tipo da transação.`,
    );
  }
  if (!categoria.ativa && categoria.id !== categoriaAtualId) {
    throw erroCampo('categoriaId', `A categoria “${categoria.nome}” está desativada.`);
  }

  const regraId = sugestao && sugestao.categoria.id === categoria.id ? sugestao.regra.id : null;
  return { categoriaId: categoria.id, regraId };
}

function autorAuditoria(autor: AuthUser) {
  return { usuarioId: autor.id, usuarioEmail: autor.email };
}

export async function criarTransacao(input: TransacaoInput, autor: AuthUser, ctx: AuditContext): Promise<TransacaoDto> {
  return prisma.$transaction(async (tx) => {
    const { categoriaId, regraId } = await resolverCategoria(tx, input);

    const criada = await tx.transaction.create({
      data: {
        tipo: input.tipo,
        valor: input.valor,
        data: input.data,
        descricao: input.descricao,
        categoriaId,
        regraId,
        formaPagamento: input.formaPagamento,
        observacoes: input.observacoes,
        criadoPorId: autor.id,
      },
      include: transacaoInclude,
    });

    await registrarAuditoria(
      {
        acao: AcaoAuditoria.CRIACAO,
        entidade: ENTIDADE,
        entidadeId: criada.id,
        descricao: `Transação #${criada.id}`,
        ...autorAuditoria(autor),
        dadosDepois: snapshot(criada),
      },
      ctx,
      tx,
    );

    return toDto(criada);
  });
}

export async function atualizarTransacao(
  id: number,
  input: TransacaoInput,
  autor: AuthUser,
  ctx: AuditContext,
): Promise<TransacaoDto> {
  return prisma.$transaction(async (tx) => {
    const antes = await tx.transaction.findFirst({ where: { id, excluidoEm: null }, include: transacaoInclude });
    if (!antes) throw naoEncontrada();
    if (antes.contaOrigem) throw vinculadaAConta(antes.contaOrigem.id);

    const { categoriaId, regraId } = await resolverCategoria(tx, input, antes.categoriaId);

    // updateMany com excluidoEm: null evita editar um registro excluído em paralelo.
    const { count } = await tx.transaction.updateMany({
      where: { id, excluidoEm: null },
      data: {
        tipo: input.tipo,
        valor: input.valor,
        data: input.data,
        descricao: input.descricao,
        categoriaId,
        regraId,
        formaPagamento: input.formaPagamento,
        observacoes: input.observacoes,
      },
    });
    if (count === 0) throw naoEncontrada();

    const depois = await tx.transaction.findUniqueOrThrow({ where: { id }, include: transacaoInclude });

    await registrarAuditoria(
      {
        acao: AcaoAuditoria.EDICAO,
        entidade: ENTIDADE,
        entidadeId: id,
        descricao: `Transação #${id}`,
        ...autorAuditoria(autor),
        dadosAntes: snapshot(antes),
        dadosDepois: snapshot(depois),
      },
      ctx,
      tx,
    );

    return toDto(depois);
  });
}

export async function excluirTransacao(id: number, autor: AuthUser, ctx: AuditContext): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const antes = await tx.transaction.findFirst({ where: { id, excluidoEm: null }, include: transacaoInclude });
    if (!antes) throw naoEncontrada();
    if (antes.contaOrigem) throw vinculadaAConta(antes.contaOrigem.id);

    const { count } = await tx.transaction.updateMany({
      where: { id, excluidoEm: null },
      data: { excluidoEm: new Date() },
    });
    if (count === 0) throw naoEncontrada();

    const depois = await tx.transaction.findUniqueOrThrow({ where: { id }, include: transacaoInclude });

    await registrarAuditoria(
      {
        acao: AcaoAuditoria.EXCLUSAO,
        entidade: ENTIDADE,
        entidadeId: id,
        descricao: `Transação #${id}`,
        ...autorAuditoria(autor),
        dadosAntes: snapshot(antes),
        dadosDepois: snapshot(depois),
      },
      ctx,
      tx,
    );
  });
}
