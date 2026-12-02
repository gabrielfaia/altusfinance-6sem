import { z } from 'zod';
import { FormatoRelatorio, StatusRelatorio, TipoMovimentacao, TipoRelatorio } from '@prisma/client';
import { dataIsoSchema } from '../../lib/schemas';
import { diferencaEmDias } from '../../lib/datas';
import { STATUS_FILTRO } from '../accounts/accounts.schemas';

export const MAX_DIAS_RELATORIO = 366;

function opcional<T extends z.ZodTypeAny>(schema: T) {
  return z.preprocess((v) => (v === '' || v === null ? undefined : v), schema.optional());
}

const tipoRelatorioSchema = z.nativeEnum(TipoRelatorio, {
  errorMap: () => ({ message: 'Selecione o tipo de relatório.' }),
});

const filtrosBase = z.object({
  tipo: tipoRelatorioSchema,
  de: opcional(dataIsoSchema('Data inicial inválida.')),
  ate: opcional(dataIsoSchema('Data final inválida.')),
  categoriaId: opcional(
    z.coerce
      .number({ invalid_type_error: 'Categoria inválida.' })
      .int('Categoria inválida.')
      .positive('Categoria inválida.')
      .max(2_147_483_647, 'Categoria inválida.'),
  ),
  contraparte: opcional(
    z
      .string({ invalid_type_error: 'Cliente/fornecedor inválido.' })
      .trim()
      .max(150, 'O cliente/fornecedor deve ter no máximo 150 caracteres.')
      .transform((v) => (v ? v : undefined)),
  ),
  tipoMovimentacao: opcional(
    z.nativeEnum(TipoMovimentacao, { errorMap: () => ({ message: 'Tipo de movimentação inválido.' }) }),
  ),
  status: opcional(z.enum(STATUS_FILTRO, { errorMap: () => ({ message: 'Status inválido.' }) })),
});

type FiltrosBrutos = z.infer<typeof filtrosBase>;

// No Zod 3 o superRefine roda mesmo quando um campo falhou (valor = z.NEVER): só compara Dates.
function refinarPeriodo(q: FiltrosBrutos, ctx: z.RefinementCtx): void {
  if (typeof q.tipo !== 'string' || q.tipo === TipoRelatorio.PROJECAO) return;
  if (q.de === undefined) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['de'], message: 'Informe a data inicial.' });
  if (q.ate === undefined) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['ate'], message: 'Informe a data final.' });
  if (!(q.de instanceof Date) || !(q.ate instanceof Date)) return;
  if (q.de.getTime() > q.ate.getTime()) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['ate'], message: 'A data inicial deve ser anterior ou igual à data final.' });
  } else if (diferencaEmDias(q.de, q.ate) + 1 > MAX_DIAS_RELATORIO) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['ate'], message: `O período pode ter no máximo ${MAX_DIAS_RELATORIO} dias.` });
  }
}

export const filtrosRelatorioSchema = filtrosBase.superRefine(refinarPeriodo);
export type FiltrosRelatorio = z.infer<typeof filtrosRelatorioSchema>;

export const gerarRelatorioSchema = filtrosBase
  .extend({
    formato: z.nativeEnum(FormatoRelatorio, { errorMap: () => ({ message: 'Selecione o formato: PDF ou Excel.' }) }),
  })
  .superRefine(refinarPeriodo);
export type GerarRelatorioInput = z.infer<typeof gerarRelatorioSchema>;

export const listarRelatoriosQuerySchema = z.object({
  status: opcional(z.nativeEnum(StatusRelatorio, { errorMap: () => ({ message: 'Status inválido.' }) })),
  tipo: opcional(tipoRelatorioSchema),
  pagina: z.coerce.number().int().min(1, 'Página inválida.').max(100_000).default(1),
  porPagina: z.coerce.number().int().min(1).max(50, 'Máximo de 50 itens por página.').default(10),
});
export type ListarRelatoriosQuery = z.infer<typeof listarRelatoriosQuerySchema>;

const MSG_MOTIVO = 'Informe o motivo da rejeição.';

export const rejeitarSchema = z.object({
  motivo: z
    .string({ required_error: MSG_MOTIVO, invalid_type_error: MSG_MOTIVO })
    .trim()
    .min(3, MSG_MOTIVO)
    .max(500, 'O motivo deve ter no máximo 500 caracteres.'),
});
