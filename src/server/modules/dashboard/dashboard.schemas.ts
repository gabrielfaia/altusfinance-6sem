import { z } from 'zod';
import { dataIsoSchema } from '../../lib/schemas';
import { diferencaEmDias } from '../../lib/datas';

export const MAX_DIAS_FLUXO = 366;

const MSG_MES = 'Informe o mês no formato AAAA-MM.';

const mesSchema = z
  .string({ invalid_type_error: MSG_MES })
  .trim()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, MSG_MES)
  .transform((s, ctx) => {
    const ano = Number(s.slice(0, 4));
    if (ano < 2000 || ano > 2100) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: MSG_MES });
      return z.NEVER;
    }
    return new Date(`${s}-01T00:00:00.000Z`);
  });

export const dashboardQuerySchema = z.object({
  mes: mesSchema.optional(),
});
export type DashboardQuery = z.infer<typeof dashboardQuerySchema>;

export const AGRUPAMENTOS = ['dia', 'semana', 'mes'] as const;
export type Agrupamento = (typeof AGRUPAMENTOS)[number];

export const fluxoCaixaQuerySchema = z
  .object({
    de: dataIsoSchema('Data inicial inválida.').optional(),
    ate: dataIsoSchema('Data final inválida.').optional(),
    agrupar: z.enum(AGRUPAMENTOS, { errorMap: () => ({ message: 'Agrupamento inválido (dia, semana ou mes).' }) }).default('dia'),
  })
  .superRefine((q, ctx) => {
    // No Zod 3 o superRefine ainda roda quando um campo falhou (valor = z.NEVER): só compara Dates válidas.
    if (!(q.de instanceof Date) || !(q.ate instanceof Date)) return;
    if (q.de.getTime() > q.ate.getTime()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['ate'], message: 'A data inicial deve ser anterior ou igual à data final.' });
    } else if (diferencaEmDias(q.de, q.ate) + 1 > MAX_DIAS_FLUXO) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['ate'], message: `O período pode ter no máximo ${MAX_DIAS_FLUXO} dias.` });
    }
  });
export type FluxoCaixaQuery = z.infer<typeof fluxoCaixaQuerySchema>;
