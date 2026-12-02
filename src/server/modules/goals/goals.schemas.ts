import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { dataIsoSchema } from '../../lib/schemas';
import { diferencaEmDias } from '../../lib/datas';
import { valorSchema } from '../transactions/transactions.schemas';
import { FASES, REGRAS_TIPO, SITUACOES, TIPOS_META, type TipoMetaSuportado } from './goals.regras';

export const MAX_DIAS_META = 366;

const MSG_TITULO = 'Informe o título da meta.';
const MSG_TIPO = 'Selecione o tipo de meta.';

function opcional<T extends z.ZodTypeAny>(schema: T) {
  return z.preprocess((v) => (v === '' || v === null ? undefined : v), schema.optional());
}

const tipoMetaSchema = z.enum(TIPOS_META, { errorMap: () => ({ message: MSG_TIPO }) });

// Unidade (R$/%) e sentido (acima/abaixo de) não são enviados: derivam do tipo.
export const metaInputSchema = z
  .object({
    titulo: z
      .string({ required_error: MSG_TITULO, invalid_type_error: MSG_TITULO })
      .trim()
      .min(1, MSG_TITULO)
      .max(120, 'O título deve ter no máximo 120 caracteres.'),
    tipo: tipoMetaSchema,
    valorAlvo: valorSchema,
    periodoInicio: dataIsoSchema('Informe a data inicial do período.'),
    periodoFim: dataIsoSchema('Informe a data final do período.'),
    categoriaId: z
      .number({ invalid_type_error: 'Categoria inválida.' })
      .int('Categoria inválida.')
      .positive('Categoria inválida.')
      .max(2_147_483_647, 'Categoria inválida.')
      .nullish()
      .transform((v) => v ?? null),
    descricao: z
      .string({ invalid_type_error: 'Observação inválida.' })
      .trim()
      .max(500, 'A observação deve ter no máximo 500 caracteres.')
      .nullish()
      .transform((v) => (v ? v : null)),
  })
  .superRefine((m, ctx) => {
    // No Zod 3 o superRefine roda mesmo quando um campo falhou (valor = z.NEVER): checar os tipos.
    if (m.periodoInicio instanceof Date && m.periodoFim instanceof Date) {
      if (m.periodoInicio.getTime() > m.periodoFim.getTime()) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['periodoFim'], message: 'A data final deve ser igual ou posterior à data inicial.' });
      } else if (diferencaEmDias(m.periodoInicio, m.periodoFim) + 1 > MAX_DIAS_META) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['periodoFim'], message: `O período da meta pode ter no máximo ${MAX_DIAS_META} dias.` });
      }
    }

    const regra = typeof m.tipo === 'string' && m.tipo in REGRAS_TIPO ? REGRAS_TIPO[m.tipo as TipoMetaSuportado] : undefined;
    if (!regra) return;

    if (regra.maximoPercentual !== null && m.valorAlvo instanceof Prisma.Decimal && m.valorAlvo.gt(regra.maximoPercentual)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['valorAlvo'],
        message: `Informe um percentual entre 0,01% e ${regra.maximoPercentual.toLocaleString('pt-BR')}%.`,
      });
    }
    if (regra.categoria === null && typeof m.categoriaId === 'number') {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['categoriaId'], message: 'Este tipo de meta não usa categoria.' });
    }
  });
export type MetaInput = z.infer<typeof metaInputSchema>;

export const STATUS_LISTA = ['ATIVAS', 'ARQUIVADAS', 'TODAS'] as const;

export const listarMetasQuerySchema = z
  .object({
    status: opcional(z.enum(STATUS_LISTA, { errorMap: () => ({ message: 'Status inválido (ATIVAS, ARQUIVADAS ou TODAS).' }) })),
    tipo: opcional(tipoMetaSchema),
    situacao: opcional(z.enum(SITUACOES, { errorMap: () => ({ message: 'Situação inválida.' }) })),
    fase: opcional(z.enum(FASES, { errorMap: () => ({ message: 'Fase inválida (FUTURA, ANDAMENTO ou ENCERRADA).' }) })),
    de: opcional(dataIsoSchema('Data inicial inválida.')),
    ate: opcional(dataIsoSchema('Data final inválida.')),
  })
  .superRefine((q, ctx) => {
    if (q.de instanceof Date && q.ate instanceof Date && q.de.getTime() > q.ate.getTime()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['ate'], message: 'A data inicial deve ser anterior ou igual à data final.' });
    }
  });
export type ListarMetasQuery = z.infer<typeof listarMetasQuerySchema>;
