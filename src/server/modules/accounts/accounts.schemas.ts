import { z } from 'zod';
import { Periodicidade, TipoConta } from '@prisma/client';
import { dataIsoSchema } from '../../lib/schemas';
import { formaPagamentoSchema, valorSchema } from '../transactions/transactions.schemas';

const MSG_DESCRICAO = 'Informe a descrição.';
const MSG_CONTRAPARTE = 'Informe o fornecedor ou cliente.';
const MSG_CATEGORIA = 'Selecione uma categoria.';

const tipoContaSchema = z.nativeEnum(TipoConta, {
  errorMap: () => ({ message: 'Selecione o tipo: a pagar ou a receber.' }),
});

const periodicidadeSchema = z.nativeEnum(Periodicidade, {
  errorMap: () => ({ message: 'Selecione a periodicidade.' }),
});

const observacoesSchema = z
  .string({ invalid_type_error: 'Observações inválidas.' })
  .trim()
  .max(1000, 'As observações devem ter no máximo 1000 caracteres.')
  .nullish()
  .transform((v) => (v ? v : null));

export const contaInputSchema = z
  .object({
    tipo: tipoContaSchema,
    descricao: z
      .string({ required_error: MSG_DESCRICAO, invalid_type_error: MSG_DESCRICAO })
      .trim()
      .min(1, MSG_DESCRICAO)
      .max(255, 'A descrição deve ter no máximo 255 caracteres.'),
    contraparte: z
      .string({ required_error: MSG_CONTRAPARTE, invalid_type_error: MSG_CONTRAPARTE })
      .trim()
      .min(1, MSG_CONTRAPARTE)
      .max(150, 'O nome deve ter no máximo 150 caracteres.'),
    valor: valorSchema,
    vencimento: dataIsoSchema('Informe uma data de vencimento válida.'),
    // Obrigatória: a baixa gera uma transação, que sempre tem categoria
    categoriaId: z
      .number({ required_error: MSG_CATEGORIA, invalid_type_error: MSG_CATEGORIA })
      .int(MSG_CATEGORIA)
      .positive(MSG_CATEGORIA),
    recorrente: z.boolean({ invalid_type_error: 'Valor inválido.' }).default(false),
    periodicidade: periodicidadeSchema.nullish(),
    observacoes: observacoesSchema,
  })
  .superRefine((c, ctx) => {
    if (c.recorrente && !c.periodicidade) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['periodicidade'], message: 'Selecione a periodicidade.' });
    }
  })
  .transform((c) => ({ ...c, periodicidade: c.recorrente ? (c.periodicidade ?? null) : null }));
export type ContaInput = z.infer<typeof contaInputSchema>;

export const baixaInputSchema = z.object({
  dataPagamento: dataIsoSchema('Informe a data do pagamento.'),
  valorPago: valorSchema,
  formaPagamento: formaPagamentoSchema.nullish().transform((v) => v ?? null),
  observacoes: observacoesSchema,
});
export type BaixaInput = z.infer<typeof baixaInputSchema>;

// ABERTO = pendentes + vencidas
export const STATUS_FILTRO = ['PENDENTE', 'VENCIDO', 'PAGO', 'ABERTO'] as const;
export type StatusFiltro = (typeof STATUS_FILTRO)[number];

export const ORDENACOES_CONTA = ['situacao', 'vencimento', 'valor', 'descricao', 'contraparte'] as const;

export const listarContasQuerySchema = z
  .object({
    tipo: tipoContaSchema.optional(),
    status: z.enum(STATUS_FILTRO, { errorMap: () => ({ message: 'Status inválido.' }) }).optional(),
    de: dataIsoSchema('Data inicial inválida.').optional(),
    ate: dataIsoSchema('Data final inválida.').optional(),
    categoriaId: z.coerce.number().int().positive('Categoria inválida.').max(2_147_483_647).optional(),
    busca: z
      .string()
      .trim()
      .max(100, 'A busca deve ter no máximo 100 caracteres.')
      .optional()
      .transform((v) => (v ? v : undefined)),
    pagina: z.coerce.number().int().min(1, 'Página inválida.').max(100_000).default(1),
    porPagina: z.coerce.number().int().min(1).max(100, 'Máximo de 100 itens por página.').default(10),
    ordenarPor: z.enum(ORDENACOES_CONTA).default('situacao'),
    ordem: z.enum(['asc', 'desc']).default('asc'),
  })
  .superRefine((q, ctx) => {
    // No Zod 3 o refine do objeto roda mesmo quando um campo falhou: só compara Dates válidas.
    if (q.de instanceof Date && q.ate instanceof Date && q.de.getTime() > q.ate.getTime()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['ate'], message: 'A data inicial deve ser anterior ou igual à data final.' });
    }
  });
export type ListarContasQuery = z.infer<typeof listarContasQuerySchema>;

export const alertasQuerySchema = z.object({
  dias: z.coerce.number().int('Informe um número de dias.').min(0, 'Mínimo de 0 dias.').max(60, 'Máximo de 60 dias.').default(3),
});
