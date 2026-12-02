import { AcaoAuditoria, Prisma, type SentidoMeta, type TipoMeta, type TipoMovimentacao, type UnidadeMeta } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { AppError } from '../../errors/AppError';
import { toIsoDate } from '../../lib/schemas';
import type { AuthUser } from '../../types/express';
import { registrarAuditoria, type AuditContext } from '../audit/audit.service';
import { rotuloPeriodo } from '../reports/reports.format';
import { CalculadoraMetas, type ProgressoDto } from './goals.calculo';
import { REGRAS_TIPO, SITUACOES, tipoPeriodo, type SituacaoMeta, type TipoMetaSuportado, type TipoPeriodo } from './goals.regras';
import type { ListarMetasQuery, MetaInput } from './goals.schemas';

const ENTIDADE = 'Goal';
export const MAX_METAS_LISTA = 200;

const metaInclude = {
  categoria: { select: { id: true, nome: true, tipo: true, ativa: true } },
  criadoPor: { select: { id: true, nome: true } },
} satisfies Prisma.GoalInclude;

type MetaComRelacoes = Prisma.GoalGetPayload<{ include: typeof metaInclude }>;

export interface MetaDto {
  id: number;
  titulo: string;
  descricao: string | null;
  tipo: TipoMeta;
  unidade: UnidadeMeta;
  sentido: SentidoMeta;
  valorAlvo: string;
  categoria: { id: number; nome: string; tipo: TipoMovimentacao; ativa: boolean } | null;
  periodo: { de: string; ate: string; rotulo: string; tipo: TipoPeriodo };
  ativa: boolean;
  progresso: ProgressoDto;
  criadoPor: { id: number; nome: string };
  criadoEm: string;
  atualizadoEm: string;
}

export interface ListaMetasDto {
  itens: MetaDto[];
  total: number;
  truncado: boolean;
  resumo: Record<SituacaoMeta, number>;
  hoje: string;
  atualizadoEm: string;
}

function toDto(m: MetaComRelacoes, progresso: ProgressoDto): MetaDto {
  const de = toIsoDate(m.periodoInicio);
  const ate = toIsoDate(m.periodoFim);
  return {
    id: m.id,
    titulo: m.titulo,
    descricao: m.descricao,
    tipo: m.tipo,
    unidade: m.unidade,
    sentido: m.sentido,
    valorAlvo: m.valorAlvo.toFixed(2),
    categoria: m.categoria,
    periodo: { de, ate, rotulo: rotuloPeriodo(de, ate), tipo: tipoPeriodo(m.periodoInicio, m.periodoFim) },
    ativa: m.ativa,
    progresso,
    criadoPor: m.criadoPor,
    criadoEm: m.criadoEm.toISOString(),
    atualizadoEm: m.atualizadoEm.toISOString(),
  };
}

function snapshot(m: MetaComRelacoes): Prisma.InputJsonObject {
  return {
    id: m.id,
    titulo: m.titulo,
    tipo: m.tipo,
    unidade: m.unidade,
    sentido: m.sentido,
    valorAlvo: m.valorAlvo.toFixed(2),
    periodoInicio: toIsoDate(m.periodoInicio),
    periodoFim: toIsoDate(m.periodoFim),
    categoriaId: m.categoriaId,
    categoria: m.categoria?.nome ?? null,
    descricao: m.descricao,
    ativa: m.ativa,
  };
}

function autorAuditoria(autor: AuthUser) {
  return { usuarioId: autor.id, usuarioEmail: autor.email };
}

const naoEncontrada = () => AppError.notFound('Meta não encontrada.');

function erroCampo(campo: string, mensagem: string): AppError {
  return AppError.badRequest(mensagem, [{ campo, mensagem }]);
}

async function comProgresso(m: MetaComRelacoes, calc = new CalculadoraMetas()): Promise<MetaDto> {
  return toDto(m, await calc.progresso(m));
}

async function validarCategoria(
  db: Prisma.TransactionClient,
  tipo: TipoMetaSuportado,
  categoriaId: number | null,
  categoriaAtualId: number | null = null,
): Promise<void> {
  if (categoriaId === null) return;
  const esperado = REGRAS_TIPO[tipo].categoria;
  if (esperado === null) throw erroCampo('categoriaId', 'Este tipo de meta não usa categoria.');
  const cat = await db.category.findUnique({ where: { id: categoriaId }, select: { nome: true, tipo: true, ativa: true } });
  if (!cat) throw erroCampo('categoriaId', 'Categoria não encontrada.');
  if (cat.tipo !== esperado) {
    throw erroCampo(
      'categoriaId',
      `A categoria “${cat.nome}” é de ${cat.tipo === 'RECEITA' ? 'receita' : 'despesa'}; esta meta precisa de uma categoria de ${esperado === 'RECEITA' ? 'receita' : 'despesa'}.`,
    );
  }
  if (!cat.ativa && categoriaId !== categoriaAtualId) throw erroCampo('categoriaId', `A categoria “${cat.nome}” está desativada.`);
}

function dadosGravacao(input: MetaInput) {
  const regra = REGRAS_TIPO[input.tipo];
  return {
    titulo: input.titulo,
    tipo: input.tipo,
    unidade: regra.unidade,
    sentido: regra.sentido,
    valorAlvo: input.valorAlvo,
    periodoInicio: input.periodoInicio,
    periodoFim: input.periodoFim,
    categoriaId: input.categoriaId,
    descricao: input.descricao,
  };
}

const ORDEM_FASE = { ANDAMENTO: 0, FUTURA: 1, ENCERRADA: 2 } as const;

function compararMetas(a: MetaDto, b: MetaDto): number {
  const fa = ORDEM_FASE[a.progresso.fase];
  const fb = ORDEM_FASE[b.progresso.fase];
  if (fa !== fb) return fa - fb;
  let c = 0;
  if (a.progresso.fase === 'ANDAMENTO') c = a.periodo.ate.localeCompare(b.periodo.ate);
  else if (a.progresso.fase === 'FUTURA') c = a.periodo.de.localeCompare(b.periodo.de);
  else c = b.periodo.ate.localeCompare(a.periodo.ate);
  return c || a.periodo.de.localeCompare(b.periodo.de) || a.id - b.id;
}

export async function listarMetas(q: ListarMetasQuery, agora: Date = new Date()): Promise<ListaMetasDto> {
  const where: Prisma.GoalWhereInput = {};
  const status = q.status ?? 'ATIVAS';
  if (status !== 'TODAS') where.ativa = status === 'ATIVAS';
  if (q.tipo) where.tipo = q.tipo;
  if (q.de) where.periodoFim = { gte: q.de };
  if (q.ate) where.periodoInicio = { lte: q.ate };

  const metas = await prisma.goal.findMany({
    where,
    include: metaInclude,
    orderBy: [{ periodoInicio: 'desc' }, { id: 'asc' }],
    take: MAX_METAS_LISTA + 1,
  });
  const truncado = metas.length > MAX_METAS_LISTA;

  const calc = new CalculadoraMetas(agora);
  let itens = await Promise.all(metas.slice(0, MAX_METAS_LISTA).map((m) => comProgresso(m, calc)));
  if (q.situacao) itens = itens.filter((m) => m.progresso.situacao === q.situacao);
  if (q.fase) itens = itens.filter((m) => m.progresso.fase === q.fase);
  itens.sort(compararMetas);

  const resumo = Object.fromEntries(SITUACOES.map((s) => [s, 0])) as Record<SituacaoMeta, number>;
  for (const m of itens) resumo[m.progresso.situacao] += 1;

  return { itens, total: itens.length, truncado, resumo, hoje: toIsoDate(calc.hoje), atualizadoEm: new Date().toISOString() };
}

export async function obterMeta(id: number, agora: Date = new Date()): Promise<MetaDto> {
  const m = await prisma.goal.findUnique({ where: { id }, include: metaInclude });
  if (!m) throw naoEncontrada();
  return comProgresso(m, new CalculadoraMetas(agora));
}

export async function criarMeta(input: MetaInput, autor: AuthUser, ctx: AuditContext): Promise<MetaDto> {
  const criada = await prisma.$transaction(async (tx) => {
    await validarCategoria(tx, input.tipo, input.categoriaId);
    const m = await tx.goal.create({ data: { ...dadosGravacao(input), criadoPorId: autor.id }, include: metaInclude });
    await registrarAuditoria(
      {
        acao: AcaoAuditoria.CRIACAO,
        entidade: ENTIDADE,
        entidadeId: m.id,
        descricao: `Meta #${m.id} – ${m.titulo}`,
        ...autorAuditoria(autor),
        dadosDepois: snapshot(m),
      },
      ctx,
      tx,
    );
    return m;
  });
  return comProgresso(criada);
}

export async function atualizarMeta(id: number, input: MetaInput, autor: AuthUser, ctx: AuditContext): Promise<MetaDto> {
  const depois = await prisma.$transaction(async (tx) => {
    const antes = await tx.goal.findUnique({ where: { id }, include: metaInclude });
    if (!antes) throw naoEncontrada();
    await validarCategoria(tx, input.tipo, input.categoriaId, antes.categoriaId);

    const m = await tx.goal.update({ where: { id }, data: dadosGravacao(input), include: metaInclude });
    await registrarAuditoria(
      {
        acao: AcaoAuditoria.EDICAO,
        entidade: ENTIDADE,
        entidadeId: id,
        descricao: `Meta #${id} – ${m.titulo}`,
        ...autorAuditoria(autor),
        dadosAntes: snapshot(antes),
        dadosDepois: snapshot(m),
      },
      ctx,
      tx,
    );
    return m;
  });
  return comProgresso(depois);
}

// Idempotente: repetir não grava auditoria de novo.
export async function alterarArquivamento(id: number, arquivar: boolean, autor: AuthUser, ctx: AuditContext): Promise<MetaDto> {
  const resultado = await prisma.$transaction(async (tx) => {
    const antes = await tx.goal.findUnique({ where: { id }, include: metaInclude });
    if (!antes) throw naoEncontrada();
    if (antes.ativa === !arquivar) return antes;

    const m = await tx.goal.update({ where: { id }, data: { ativa: !arquivar }, include: metaInclude });
    await registrarAuditoria(
      {
        acao: arquivar ? AcaoAuditoria.DESATIVACAO : AcaoAuditoria.REATIVACAO,
        entidade: ENTIDADE,
        entidadeId: id,
        descricao: `Meta #${id} – ${m.titulo} (${arquivar ? 'arquivada' : 'reativada'})`,
        ...autorAuditoria(autor),
        dadosAntes: snapshot(antes),
        dadosDepois: snapshot(m),
      },
      ctx,
      tx,
    );
    return m;
  });
  return comProgresso(resultado);
}
