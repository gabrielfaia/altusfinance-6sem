import type { Prisma, TipoMovimentacao } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { escolherRegra } from './categorization';

export interface SugestaoCategoria {
  categoria: { id: number; nome: string; tipo: TipoMovimentacao };
  regra: { id: number; palavraChave: string };
}

type Db = Pick<Prisma.TransactionClient, 'categoryRule'>;

export async function sugerirCategoria(
  descricao: string,
  tipo: TipoMovimentacao,
  db: Db = prisma,
): Promise<SugestaoCategoria | null> {
  if (!descricao.trim()) return null;

  const regras = await db.categoryRule.findMany({
    where: { ativa: true, categoria: { ativa: true, tipo } },
    select: {
      id: true,
      palavraChave: true,
      prioridade: true,
      categoria: { select: { id: true, nome: true, tipo: true } },
    },
  });

  const regra = escolherRegra(descricao, regras);
  if (!regra) return null;
  return { categoria: regra.categoria, regra: { id: regra.id, palavraChave: regra.palavraChave } };
}
