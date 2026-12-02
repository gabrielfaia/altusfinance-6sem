import type { AcaoAuditoria, Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { AppError } from '../../errors/AppError';
import { filtroBuscaNormalizada } from '../../lib/busca';
import type { ListarAuditoriaQuery } from './audit.schemas';

const listaSelect = {
  id: true,
  criadoEm: true,
  acao: true,
  entidade: true,
  entidadeId: true,
  descricao: true,
  usuarioEmail: true,
  dadosAntes: true,
  dadosDepois: true,
  usuario: { select: { id: true, nome: true } },
} satisfies Prisma.AuditLogSelect;

const detalheSelect = { ...listaSelect, ip: true, userAgent: true } satisfies Prisma.AuditLogSelect;

type LogRow = Prisma.AuditLogGetPayload<{ select: typeof listaSelect }>;

export interface AlteracaoDto {
  campo: string;
  antes: Prisma.JsonValue;
  depois: Prisma.JsonValue;
}

export interface LogAuditoriaDto {
  id: number;
  criadoEm: string;
  acao: AcaoAuditoria;
  entidade: string;
  entidadeId: string | null;
  descricao: string | null;
  usuario: { id: number; nome: string } | null;
  usuarioEmail: string | null;
  alteracoes: AlteracaoDto[];
}

export interface LogAuditoriaDetalheDto extends LogAuditoriaDto {
  dadosAntes: Prisma.JsonValue | null;
  dadosDepois: Prisma.JsonValue | null;
  ip: string | null;
  userAgent: string | null;
}

function isObjeto(v: Prisma.JsonValue | null): v is Prisma.JsonObject {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

export function calcularAlteracoes(antes: Prisma.JsonValue | null, depois: Prisma.JsonValue | null): AlteracaoDto[] {
  if (!isObjeto(antes) && !isObjeto(depois)) return [];
  const a: Prisma.JsonObject = isObjeto(antes) ? antes : {};
  const d: Prisma.JsonObject = isObjeto(depois) ? depois : {};
  const chaves = [...new Set([...Object.keys(a), ...Object.keys(d)])].filter((k) => k !== 'id');
  const resultado: AlteracaoDto[] = [];
  for (const campo of chaves) {
    const va = a[campo] ?? null;
    const vd = d[campo] ?? null;
    if (JSON.stringify(va) !== JSON.stringify(vd)) resultado.push({ campo, antes: va, depois: vd });
  }
  return resultado;
}

function toDto(l: LogRow): LogAuditoriaDto {
  return {
    id: l.id,
    criadoEm: l.criadoEm.toISOString(),
    acao: l.acao,
    entidade: l.entidade,
    entidadeId: l.entidadeId,
    descricao: l.descricao,
    usuario: l.usuario,
    usuarioEmail: l.usuarioEmail,
    alteracoes: calcularAlteracoes(l.dadosAntes, l.dadosDepois),
  };
}

export interface ListaAuditoriaDto {
  itens: LogAuditoriaDto[];
  pagina: number;
  porPagina: number;
  total: number;
  totalPaginas: number;
}

function montarFiltro(q: ListarAuditoriaQuery): Prisma.AuditLogWhereInput {
  const where: Prisma.AuditLogWhereInput = {};
  if (q.de || q.ate) where.criadoEm = { ...(q.de ? { gte: q.de } : {}), ...(q.ate ? { lte: q.ate } : {}) };
  if (q.usuarioId) where.usuarioId = q.usuarioId;
  if (q.acao) where.acao = q.acao;
  if (q.entidade) where.entidade = q.entidade;
  if (q.busca) {
    const id = q.busca.replace(/^#/, '');
    where.OR = [
      { descricao: { contains: q.busca, mode: 'insensitive' } },
      { usuarioEmail: { contains: q.busca, mode: 'insensitive' } },
      filtroBuscaNormalizada(q.busca),
      ...(/^\d{1,18}$/.test(id) ? [{ entidadeId: id }] : []),
    ];
  }
  return where;
}

export async function listarAuditoria(q: ListarAuditoriaQuery): Promise<ListaAuditoriaDto> {
  const where = montarFiltro(q);
  const [itens, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      select: listaSelect,
      orderBy: [{ criadoEm: 'desc' }, { id: 'desc' }],
      skip: (q.pagina - 1) * q.porPagina,
      take: q.porPagina,
    }),
    prisma.auditLog.count({ where }),
  ]);

  return {
    itens: itens.map(toDto),
    pagina: q.pagina,
    porPagina: q.porPagina,
    total,
    totalPaginas: Math.max(1, Math.ceil(total / q.porPagina)),
  };
}

export async function obterLogAuditoria(id: number): Promise<LogAuditoriaDetalheDto> {
  const l = await prisma.auditLog.findUnique({ where: { id }, select: detalheSelect });
  if (!l) throw AppError.notFound('Registro de auditoria não encontrado.');
  return {
    ...toDto(l),
    dadosAntes: l.dadosAntes,
    dadosDepois: l.dadosDepois,
    ip: l.ip,
    userAgent: l.userAgent,
  };
}
