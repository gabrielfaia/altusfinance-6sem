import { AcaoAuditoria, Prisma, TipoMovimentacao } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { AppError } from '../../errors/AppError';
import type { AuthUser } from '../../types/express';
import { registrarAuditoria, type AuditContext } from '../audit/audit.service';
import type { AtualizarCategoriaInput, CriarCategoriaInput, CriarRegraInput } from './categories.schemas';

const ENTIDADE_CATEGORIA = 'Category';
const ENTIDADE_REGRA = 'CategoryRule';

const TIPO_LABEL: Record<TipoMovimentacao, string> = { RECEITA: 'Receita', DESPESA: 'Despesa' };

const regraSelect = { id: true, palavraChave: true, prioridade: true } satisfies Prisma.CategoryRuleSelect;

const categoriaInclude = {
  regras: { where: { ativa: true }, select: regraSelect, orderBy: [{ prioridade: 'desc' }, { palavraChave: 'asc' }] },
  _count: { select: { transacoes: { where: { excluidoEm: null } } } },
} satisfies Prisma.CategoryInclude;

type CategoriaComRelacoes = Prisma.CategoryGetPayload<{ include: typeof categoriaInclude }>;

export interface RegraDto {
  id: number;
  palavraChave: string;
  prioridade: number;
}

export interface CategoriaDto {
  id: number;
  nome: string;
  tipo: TipoMovimentacao;
  ativa: boolean;
  totalTransacoes: number;
  regras: RegraDto[];
}

function toDto(c: CategoriaComRelacoes): CategoriaDto {
  return {
    id: c.id,
    nome: c.nome,
    tipo: c.tipo,
    ativa: c.ativa,
    totalTransacoes: c._count.transacoes,
    regras: c.regras,
  };
}

function snapshotCategoria(c: { id: number; nome: string; tipo: TipoMovimentacao; ativa: boolean }): Prisma.InputJsonObject {
  return { id: c.id, nome: c.nome, tipo: c.tipo, ativa: c.ativa };
}

function snapshotRegra(r: { id: number; palavraChave: string; prioridade: number; categoriaId: number; ativa: boolean }): Prisma.InputJsonObject {
  return { id: r.id, palavraChave: r.palavraChave, prioridade: r.prioridade, categoriaId: r.categoriaId, ativa: r.ativa };
}

const categoriaNaoEncontrada = () => AppError.notFound('Categoria não encontrada.');

function autorAuditoria(autor: AuthUser) {
  return { usuarioId: autor.id, usuarioEmail: autor.email };
}

// Nome único por tipo, sem diferenciar maiúsculas (o índice do banco diferencia).
async function garantirNomeLivre(
  tx: Prisma.TransactionClient,
  nome: string,
  tipo: TipoMovimentacao,
  ignorarId?: number,
): Promise<void> {
  const existente = await tx.category.findFirst({
    where: { tipo, nome: { equals: nome, mode: 'insensitive' }, ...(ignorarId ? { id: { not: ignorarId } } : {}) },
    select: { id: true },
  });
  if (existente) {
    throw AppError.conflict(`Já existe uma categoria “${nome}” do tipo ${TIPO_LABEL[tipo]}.`, [
      { campo: 'nome', mensagem: 'Já existe uma categoria com esse nome.' },
    ]);
  }
}

export async function listarCategorias(filtro: { tipo?: TipoMovimentacao; incluirInativas: boolean }): Promise<CategoriaDto[]> {
  const categorias = await prisma.category.findMany({
    where: { ...(filtro.tipo ? { tipo: filtro.tipo } : {}), ...(filtro.incluirInativas ? {} : { ativa: true }) },
    include: categoriaInclude,
    orderBy: [{ tipo: 'asc' }, { nome: 'asc' }],
  });
  return categorias.map(toDto);
}

export async function criarCategoria(input: CriarCategoriaInput, autor: AuthUser, ctx: AuditContext): Promise<CategoriaDto> {
  return prisma.$transaction(async (tx) => {
    await garantirNomeLivre(tx, input.nome, input.tipo);
    const criada = await tx.category.create({ data: { nome: input.nome, tipo: input.tipo }, include: categoriaInclude });
    await registrarAuditoria(
      {
        acao: AcaoAuditoria.CRIACAO,
        entidade: ENTIDADE_CATEGORIA,
        entidadeId: criada.id,
        descricao: `Categoria “${criada.nome}”`,
        ...autorAuditoria(autor),
        dadosDepois: snapshotCategoria(criada),
      },
      ctx,
      tx,
    );
    return toDto(criada);
  });
}

export async function atualizarCategoria(
  id: number,
  input: AtualizarCategoriaInput,
  autor: AuthUser,
  ctx: AuditContext,
): Promise<CategoriaDto> {
  return prisma.$transaction(async (tx) => {
    const antes = await tx.category.findUnique({ where: { id } });
    if (!antes) throw categoriaNaoEncontrada();

    if (input.nome !== undefined && input.nome !== antes.nome) await garantirNomeLivre(tx, input.nome, antes.tipo, id);

    const depois = await tx.category.update({
      where: { id },
      data: { ...(input.nome !== undefined ? { nome: input.nome } : {}), ...(input.ativa !== undefined ? { ativa: input.ativa } : {}) },
      include: categoriaInclude,
    });

    const mudouStatus = input.ativa !== undefined && input.ativa !== antes.ativa;
    const mudouNome = depois.nome !== antes.nome;
    const acao =
      mudouStatus && !mudouNome
        ? depois.ativa
          ? AcaoAuditoria.REATIVACAO
          : AcaoAuditoria.DESATIVACAO
        : AcaoAuditoria.EDICAO;

    await registrarAuditoria(
      {
        acao,
        entidade: ENTIDADE_CATEGORIA,
        entidadeId: id,
        descricao: `Categoria “${depois.nome}”`,
        ...autorAuditoria(autor),
        dadosAntes: snapshotCategoria(antes),
        dadosDepois: snapshotCategoria(depois),
      },
      ctx,
      tx,
    );
    return toDto(depois);
  });
}

// Exclusão física só sem nenhum vínculo (inclusive transações excluídas logicamente); em uso, desativar.
export async function excluirCategoria(id: number, autor: AuthUser, ctx: AuditContext): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const categoria = await tx.category.findUnique({ where: { id }, include: { regras: true } });
    if (!categoria) throw categoriaNaoEncontrada();

    const [transacoesAtivas, transacoesTotal, contas, metas] = await Promise.all([
      tx.transaction.count({ where: { categoriaId: id, excluidoEm: null } }),
      tx.transaction.count({ where: { categoriaId: id } }),
      tx.account.count({ where: { categoriaId: id } }),
      // Metas por categoria (inclusive arquivadas): sem isso a meta viraria "total" (FK SET NULL)
      tx.goal.count({ where: { categoriaId: id } }),
    ]);

    if (transacoesTotal > 0 || contas > 0 || metas > 0) {
      const motivo =
        transacoesAtivas > 0
          ? `possui ${transacoesAtivas} ${transacoesAtivas === 1 ? 'transação vinculada' : 'transações vinculadas'}`
          : 'está vinculada a lançamentos excluídos, contas ou metas';
      throw new AppError(
        409,
        'CATEGORY_IN_USE',
        `A categoria “${categoria.nome}” ${motivo} e não pode ser excluída. Desative-a para que não apareça em novos lançamentos.`,
        { transacoes: transacoesAtivas, transacoesExcluidas: transacoesTotal - transacoesAtivas, contas, metas, podeDesativar: true },
      );
    }

    await tx.categoryRule.deleteMany({ where: { categoriaId: id } });
    await tx.category.delete({ where: { id } });

    await registrarAuditoria(
      {
        acao: AcaoAuditoria.EXCLUSAO,
        entidade: ENTIDADE_CATEGORIA,
        entidadeId: id,
        descricao: `Categoria “${categoria.nome}”`,
        ...autorAuditoria(autor),
        dadosAntes: { ...snapshotCategoria(categoria), regras: categoria.regras.map(snapshotRegra) },
      },
      ctx,
      tx,
    );
  });
}

async function obterCategoria(tx: Prisma.TransactionClient, id: number) {
  const categoria = await tx.category.findUnique({ where: { id } });
  if (!categoria) throw categoriaNaoEncontrada();
  return categoria;
}

export async function listarRegras(categoriaId: number): Promise<RegraDto[]> {
  await obterCategoria(prisma, categoriaId);
  return prisma.categoryRule.findMany({
    where: { categoriaId, ativa: true },
    select: regraSelect,
    orderBy: [{ prioridade: 'desc' }, { palavraChave: 'asc' }],
  });
}

// Regra desativada com a mesma palavra-chave é reativada e movida para esta categoria.
export async function criarRegra(
  categoriaId: number,
  input: CriarRegraInput,
  autor: AuthUser,
  ctx: AuditContext,
): Promise<RegraDto> {
  return prisma.$transaction(async (tx) => {
    const categoria = await obterCategoria(tx, categoriaId);

    const existente = await tx.categoryRule.findUnique({
      where: { palavraChave: input.palavraChave },
      include: { categoria: { select: { nome: true } } },
    });
    if (existente?.ativa) {
      throw AppError.conflict(`A palavra-chave “${input.palavraChave}” já é usada pela categoria “${existente.categoria.nome}”.`, [
        { campo: 'palavraChave', mensagem: 'Palavra-chave já cadastrada.' },
      ]);
    }

    const regra = existente
      ? await tx.categoryRule.update({
          where: { id: existente.id },
          data: { categoriaId, prioridade: input.prioridade, ativa: true },
        })
      : await tx.categoryRule.create({ data: { palavraChave: input.palavraChave, prioridade: input.prioridade, categoriaId } });

    await registrarAuditoria(
      {
        acao: AcaoAuditoria.CRIACAO,
        entidade: ENTIDADE_REGRA,
        entidadeId: regra.id,
        descricao: `Regra “${regra.palavraChave}” → ${categoria.nome}`,
        ...autorAuditoria(autor),
        ...(existente ? { dadosAntes: snapshotRegra(existente) } : {}),
        dadosDepois: snapshotRegra(regra),
      },
      ctx,
      tx,
    );

    return { id: regra.id, palavraChave: regra.palavraChave, prioridade: regra.prioridade };
  });
}

// Regra já usada por transações é desativada (preserva transacoes.regraId); nunca usada é apagada.
export async function excluirRegra(categoriaId: number, regraId: number, autor: AuthUser, ctx: AuditContext): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const categoria = await obterCategoria(tx, categoriaId);
    const regra = await tx.categoryRule.findFirst({ where: { id: regraId, categoriaId, ativa: true } });
    if (!regra) throw AppError.notFound('Regra não encontrada.');

    const usos = await tx.transaction.count({ where: { regraId } });
    const depois = usos > 0 ? await tx.categoryRule.update({ where: { id: regraId }, data: { ativa: false } }) : null;
    if (!depois) await tx.categoryRule.delete({ where: { id: regraId } });

    await registrarAuditoria(
      {
        acao: AcaoAuditoria.EXCLUSAO,
        entidade: ENTIDADE_REGRA,
        entidadeId: regraId,
        descricao: `Regra “${regra.palavraChave}” → ${categoria.nome}`,
        ...autorAuditoria(autor),
        dadosAntes: snapshotRegra(regra),
        ...(depois ? { dadosDepois: snapshotRegra(depois) } : {}),
      },
      ctx,
      tx,
    );
  });
}
