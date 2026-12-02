import { z } from 'zod';

export const idParamSchema = z.coerce
  .number({ invalid_type_error: 'Identificador inválido.' })
  .int('Identificador inválido.')
  .positive('Identificador inválido.')
  .max(2_147_483_647, 'Identificador inválido.');

// Rejeita datas inexistentes (ex.: 2026-02-30) e anos fora de 2000-2100.
export function dataIsoSchema(mensagem: string) {
  return z
    .string({ required_error: mensagem, invalid_type_error: mensagem })
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, mensagem)
    .transform((s, ctx) => {
      const d = new Date(`${s}T00:00:00.000Z`);
      const ano = d.getUTCFullYear();
      if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s || ano < 2000 || ano > 2100) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: mensagem });
        return z.NEVER;
      }
      return d;
    });
}

export function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}
