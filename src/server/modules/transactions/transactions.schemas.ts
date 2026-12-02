import { z } from 'zod';
import { FormaPagamento, Prisma, TipoMovimentacao } from '@prisma/client';
import { dataIsoSchema } from '../../lib/schemas';

export const MSG_VALOR = 'Informe um valor maior que zero.';
const MSG_VALOR_FORMATO = 'Valor inválido. Use até 12 dígitos inteiros e 2 casas decimais (ex.: 1234.56).';
const MSG_DATA = 'Informe uma data válida.';
const MSG_DESCRICAO = 'Informe a descrição.';

export const valorSchema = z.unknown().transform((v, ctx): Prisma.Decimal => {
  if (v === undefined || v === null || v === '') {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: MSG_VALOR });
    return z.NEVER;
  }
  let s: string;
  if (typeof v === 'number') s = Number.isFinite(v) ? String(v) : '';
  else if (typeof v === 'string') s = v.trim();
  else s = '';

  if (/^-/.test(s)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: MSG_VALOR });
    return z.NEVER;
  }
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(s)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: MSG_VALOR_FORMATO });
    return z.NEVER;
  }
  const valor = new Prisma.Decimal(s);
  if (valor.lte(0)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: MSG_VALOR });
    return z.NEVER;
  }
  return valor;
});

const tipoSchema = z.nativeEnum(TipoMovimentacao, {
  errorMap: () => ({ message: 'Selecione o tipo: Receita ou Despesa.' }),
});

export const formaPagamentoSchema = z.nativeEnum(FormaPagamento, {
  errorMap: () => ({ message: 'Forma de pagamento inválida.' }),
});

export const transacaoInputSchema = z.object({
  tipo: tipoSchema,
  valor: valorSchema,
  data: dataIsoSchema(MSG_DATA),
  descricao: z
    .string({ required_error: MSG_DESCRICAO, invalid_type_error: MSG_DESCRICAO })
    .trim()
    .min(1, MSG_DESCRICAO)
    .max(255, 'A descrição deve ter no máximo 255 caracteres.'),
  // Ausente/null: aplica a regra de categorização automática
  categoriaId: z
    .number({ invalid_type_error: 'Selecione uma categoria.' })
    .int('Selecione uma categoria.')
    .positive('Selecione uma categoria.')
    .nullish(),
  formaPagamento: formaPagamentoSchema.nullish().transform((v) => v ?? null),
  observacoes: z
    .string({ invalid_type_error: 'Observações inválidas.' })
    .trim()
    .max(1000, 'As observações devem ter no máximo 1000 caracteres.')
    .nullish()
    .transform((v) => (v ? v : null)),
});
export type TransacaoInput = z.infer<typeof transacaoInputSchema>;

export const ORDENACOES = ['data', 'valor', 'descricao', 'criadoEm'] as const;
export type OrdenarPor = (typeof ORDENACOES)[number];

export const listarTransacoesQuerySchema = z
  .object({
    de: dataIsoSchema('Data inicial inválida.').optional(),
    ate: dataIsoSchema('Data final inválida.').optional(),
    tipo: tipoSchema.optional(),
    categoriaId: z.coerce.number().int().positive('Categoria inválida.').optional(),
    formaPagamento: formaPagamentoSchema.optional(),
    busca: z
      .string()
      .trim()
      .max(100, 'A busca deve ter no máximo 100 caracteres.')
      .optional()
      .transform((v) => (v ? v : undefined)),
    pagina: z.coerce.number().int().min(1, 'Página inválida.').max(100_000).default(1),
    porPagina: z.coerce.number().int().min(1).max(100, 'Máximo de 100 itens por página.').default(10),
    ordenarPor: z.enum(ORDENACOES).default('data'),
    ordem: z.enum(['asc', 'desc']).default('desc'),
  })
  .superRefine((q, ctx) => {
    // No Zod 3 o refine do objeto roda mesmo quando um campo falhou: só compara Dates válidas.
    if (q.de instanceof Date && q.ate instanceof Date && q.de.getTime() > q.ate.getTime()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['ate'], message: 'A data inicial deve ser anterior ou igual à data final.' });
    }
  });
export type ListarTransacoesQuery = z.infer<typeof listarTransacoesQuerySchema>;

export const sugerirCategoriaQuerySchema = z.object({
  descricao: z.string().max(255, 'A descrição deve ter no máximo 255 caracteres.').default(''),
  tipo: tipoSchema,
});
