import { z } from 'zod';
import { SENHA_MAX, novaSenhaSchema } from '../../lib/senha';

export const loginSchema = z.object({
  // E-mail sempre em minúsculas: o índice único do banco diferencia maiúsculas.
  email: z
    .string({ required_error: 'Informe o e-mail.' })
    .trim()
    .toLowerCase()
    .min(1, 'Informe o e-mail.')
    .max(160, 'E-mail muito longo.')
    .email('Informe um e-mail válido.'),
  // Limite evita DoS com senhas gigantes (o bcrypt só considera 72 bytes).
  senha: z.string({ required_error: 'Informe a senha.' }).min(1, 'Informe a senha.').max(200, 'Senha muito longa.'),
  manterConectado: z.boolean().optional().default(false),
});
export type LoginInput = z.infer<typeof loginSchema>;

const codigoTotp = z
  .string()
  .transform((v) => v.replace(/\s+/g, ''))
  .pipe(z.string().regex(/^\d{6}$/, 'O código deve ter 6 dígitos.'));

export const mfaActivateSchema = z.object({
  code: codigoTotp,
});

export const mfaVerifySchema = z
  .object({
    code: codigoTotp.optional(),
    recoveryCode: z.string().trim().min(8, 'Código de recuperação inválido.').max(32, 'Código de recuperação inválido.').optional(),
  })
  .refine((d) => (d.code === undefined) !== (d.recoveryCode === undefined), {
    message: 'Informe o código do aplicativo ou um código de recuperação.',
    path: ['code'],
  });
export type MfaVerifyInput = z.infer<typeof mfaVerifySchema>;

export const trocarSenhaSchema = z.object({
  senhaAtual: z
    .string({ required_error: 'Informe a senha atual.', invalid_type_error: 'Informe a senha atual.' })
    .min(1, 'Informe a senha atual.')
    .max(SENHA_MAX, 'Senha muito longa.'),
  novaSenha: novaSenhaSchema(),
});
export type TrocarSenhaInput = z.infer<typeof trocarSenhaSchema>;
