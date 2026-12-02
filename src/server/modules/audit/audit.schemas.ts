import { z } from 'zod';
import { AcaoAuditoria } from '@prisma/client';

function instanteSchema(mensagem: string) {
  return z
    .string({ invalid_type_error: mensagem })
    .trim()
    .datetime({ offset: true, message: mensagem })
    .transform((s, ctx) => {
      // O regex do Zod não confere o calendário (ex.: 2026-02-30T00:00:00Z).
      const d = new Date(s);
      const dia = s.slice(0, 10);
      const calendario = new Date(`${dia}T00:00:00.000Z`);
      if (Number.isNaN(d.getTime()) || Number.isNaN(calendario.getTime()) || calendario.toISOString().slice(0, 10) !== dia) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: mensagem });
        return z.NEVER;
      }
      return d;
    });
}

export const listarAuditoriaQuerySchema = z
  .object({
    de: instanteSchema('Data inicial inválida.').optional(),
    ate: instanteSchema('Data final inválida.').optional(),
    usuarioId: z.coerce.number().int().positive('Usuário inválido.').max(2_147_483_647, 'Usuário inválido.').optional(),
    acao: z.nativeEnum(AcaoAuditoria, { errorMap: () => ({ message: 'Ação inválida.' }) }).optional(),
    entidade: z
      .string()
      .trim()
      .max(60, 'Entidade inválida.')
      .optional()
      .transform((v) => (v ? v : undefined)),
    busca: z
      .string()
      .trim()
      .max(100, 'A busca deve ter no máximo 100 caracteres.')
      .optional()
      .transform((v) => (v ? v : undefined)),
    pagina: z.coerce.number().int().min(1, 'Página inválida.').max(100_000).default(1),
    porPagina: z.coerce.number().int().min(1).max(100, 'Máximo de 100 itens por página.').default(20),
  })
  .superRefine((q, ctx) => {
    // No Zod 3 o refine do objeto roda mesmo quando um campo falhou: só compara Dates válidas.
    if (q.de instanceof Date && q.ate instanceof Date && q.de.getTime() > q.ate.getTime()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['ate'], message: 'A data inicial deve ser anterior ou igual à data final.' });
    }
  });
export type ListarAuditoriaQuery = z.infer<typeof listarAuditoriaQuerySchema>;
