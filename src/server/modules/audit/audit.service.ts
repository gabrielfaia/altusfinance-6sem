import type { Request } from 'express';
import type { AcaoAuditoria, Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';

// Dentro de uma transação Prisma, passe o `tx` para o log ser gravado (ou desfeito) junto.

export interface AuditContext {
  ip: string | null;
  userAgent: string | null;
}

export interface AuditEntry {
  acao: AcaoAuditoria;
  entidade: string;
  entidadeId?: string | number | null;
  descricao?: string | null;
  usuarioId?: number | null;
  usuarioEmail?: string | null;
  dadosAntes?: Prisma.InputJsonValue;
  dadosDepois?: Prisma.InputJsonValue;
}

type Db = Pick<Prisma.TransactionClient, 'auditLog'>;

function truncar(value: string | null | undefined, max: number): string | null {
  if (!value) return null;
  return value.length > max ? value.slice(0, max) : value;
}

export function auditContext(req: Request): AuditContext {
  return {
    ip: truncar(req.ip, 45),
    userAgent: truncar(req.get('user-agent'), 255),
  };
}

export async function registrarAuditoria(entry: AuditEntry, ctx: AuditContext, db: Db = prisma): Promise<void> {
  await db.auditLog.create({
    data: {
      acao: entry.acao,
      entidade: entry.entidade,
      entidadeId: entry.entidadeId === undefined || entry.entidadeId === null ? null : String(entry.entidadeId),
      descricao: truncar(entry.descricao, 255),
      usuarioId: entry.usuarioId ?? null,
      usuarioEmail: truncar(entry.usuarioEmail, 160),
      ...(entry.dadosAntes !== undefined ? { dadosAntes: entry.dadosAntes } : {}),
      ...(entry.dadosDepois !== undefined ? { dadosDepois: entry.dadosDepois } : {}),
      ip: ctx.ip,
      userAgent: ctx.userAgent,
    },
  });
}
