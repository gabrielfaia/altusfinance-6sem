import { z } from 'zod';
import { TipoMovimentacao } from '@prisma/client';
import { normalizarTexto } from './categorization';

const nomeSchema = z
  .string({ required_error: 'Informe o nome da categoria.', invalid_type_error: 'Informe o nome da categoria.' })
  .trim()
  .transform((v) => v.replace(/\s+/g, ' '))
  .pipe(
    z
      .string()
      .min(2, 'O nome da categoria deve ter ao menos 2 caracteres.')
      .max(80, 'O nome da categoria deve ter no máximo 80 caracteres.'),
  );

const tipoSchema = z.nativeEnum(TipoMovimentacao, {
  errorMap: () => ({ message: 'Selecione o tipo: Receita ou Despesa.' }),
});

export const listarCategoriasQuerySchema = z.object({
  tipo: tipoSchema.optional(),
  incluirInativas: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

export const criarCategoriaSchema = z.object({
  nome: nomeSchema,
  tipo: tipoSchema,
});
export type CriarCategoriaInput = z.infer<typeof criarCategoriaSchema>;

// O tipo não muda depois de criado (as transações vinculadas dependem dele).
export const atualizarCategoriaSchema = z
  .object({
    nome: nomeSchema.optional(),
    ativa: z.boolean({ invalid_type_error: 'Valor inválido para "ativa".' }).optional(),
  })
  .refine((d) => d.nome !== undefined || d.ativa !== undefined, {
    message: 'Informe o nome ou o status da categoria.',
    path: ['nome'],
  });
export type AtualizarCategoriaInput = z.infer<typeof atualizarCategoriaSchema>;

export const criarRegraSchema = z.object({
  palavraChave: z
    .string({ required_error: 'Informe a palavra-chave.', invalid_type_error: 'Informe a palavra-chave.' })
    .transform(normalizarTexto)
    .pipe(
      z
        .string()
        .min(3, 'A palavra-chave deve ter ao menos 3 caracteres.')
        .max(80, 'A palavra-chave deve ter no máximo 80 caracteres.'),
    ),
  prioridade: z
    .number({ invalid_type_error: 'Prioridade inválida.' })
    .int('A prioridade deve ser um número inteiro.')
    .min(0, 'A prioridade deve ficar entre 0 e 100.')
    .max(100, 'A prioridade deve ficar entre 0 e 100.')
    .default(0),
});
export type CriarRegraInput = z.infer<typeof criarRegraSchema>;
