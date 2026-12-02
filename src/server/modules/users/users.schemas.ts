import { z } from 'zod';
import { Perfil } from '@prisma/client';

const nomeSchema = z
  .string({ required_error: 'Informe o nome.', invalid_type_error: 'Informe o nome.' })
  .trim()
  .transform((v) => v.replace(/\s+/g, ' '))
  .pipe(z.string().min(2, 'O nome deve ter ao menos 2 caracteres.').max(120, 'O nome deve ter no máximo 120 caracteres.'));

// Sempre em minúsculas: o índice único do banco diferencia maiúsculas.
const emailSchema = z
  .string({ required_error: 'Informe o e-mail.', invalid_type_error: 'Informe o e-mail.' })
  .trim()
  .toLowerCase()
  .min(1, 'Informe o e-mail.')
  .max(160, 'O e-mail deve ter no máximo 160 caracteres.')
  .email('Informe um e-mail válido.');

const perfilSchema = z.nativeEnum(Perfil, {
  errorMap: () => ({ message: 'Selecione o perfil: Administrador, Gestor ou Financeiro.' }),
});

export const criarUsuarioSchema = z.object({
  nome: nomeSchema,
  email: emailSchema,
  perfil: perfilSchema,
});
export type CriarUsuarioInput = z.infer<typeof criarUsuarioSchema>;

export const atualizarUsuarioSchema = criarUsuarioSchema;
export type AtualizarUsuarioInput = z.infer<typeof atualizarUsuarioSchema>;

export const listarUsuariosQuerySchema = z.object({
  busca: z
    .string()
    .trim()
    .max(100, 'A busca deve ter no máximo 100 caracteres.')
    .optional()
    .transform((v) => (v ? v : undefined)),
  perfil: perfilSchema.optional(),
  status: z.enum(['ativo', 'inativo'], { errorMap: () => ({ message: 'Situação inválida.' }) }).optional(),
  pagina: z.coerce.number().int().min(1, 'Página inválida.').max(100_000).default(1),
  porPagina: z.coerce.number().int().min(1).max(100, 'Máximo de 100 itens por página.').default(20),
});
export type ListarUsuariosQuery = z.infer<typeof listarUsuariosQuerySchema>;

const MSG_CONFIRMACAO = 'Para confirmar, digite ANONIMIZAR.';

export const anonimizarUsuarioSchema = z.object({
  confirmacao: z
    .string({ required_error: MSG_CONFIRMACAO, invalid_type_error: MSG_CONFIRMACAO })
    .trim()
    .refine((v) => v === 'ANONIMIZAR', MSG_CONFIRMACAO),
});
