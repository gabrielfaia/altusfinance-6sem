import { z } from 'zod';

// Carrega o .env da raiz quando existir (Node >= 20.12).
try {
  process.loadEnvFile();
} catch {
  // sem .env: segue com o ambiente do processo
}

// Valores de desenvolvimento do .env.example, recusados quando NODE_ENV=production.
const DEV_JWT_MARKER = 'DEV-ONLY';
const DEV_MFA_ENCRYPTION_KEY = '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff';

const envSchema = z
  .object({
    // Obrigatória: um deploy sem NODE_ENV não pode cair silenciosamente no modo de desenvolvimento.
    NODE_ENV: z.enum(['development', 'test', 'production'], {
      required_error: 'NODE_ENV é obrigatória (development, test ou production)',
      invalid_type_error: 'NODE_ENV deve ser development, test ou production',
    }),
    COOKIE_SECURE: z
      .enum(['true', 'false'], { errorMap: () => ({ message: 'COOKIE_SECURE deve ser true ou false' }) })
      .optional()
      .transform((v) => (v === undefined ? undefined : v === 'true')),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(3333),
    DATABASE_URL: z
      .string({ required_error: 'DATABASE_URL é obrigatória' })
      .startsWith('postgresql://', 'DATABASE_URL deve começar com postgresql://'),
    CORS_ORIGIN: z
      .string()
      .default('http://localhost:5173')
      .transform((v) =>
        v
          .split(',')
          .map((o) => o.trim())
          .filter(Boolean),
      ),
    JSON_BODY_LIMIT: z.string().default('100kb'),
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
    TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),
    JWT_SECRET: z
      .string({ required_error: 'JWT_SECRET é obrigatória' })
      .min(32, 'JWT_SECRET deve ter pelo menos 32 caracteres'),
    MFA_ENCRYPTION_KEY: z
      .string({ required_error: 'MFA_ENCRYPTION_KEY é obrigatória' })
      .regex(/^[0-9a-fA-F]{64}$/, 'MFA_ENCRYPTION_KEY deve ter 64 caracteres hexadecimais (32 bytes)'),
  })
  .superRefine((v, ctx) => {
    if (v.NODE_ENV !== 'production') return;
    if (v.JWT_SECRET.includes(DEV_JWT_MARKER)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_SECRET'],
        message: 'valor de desenvolvimento não pode ser usado em produção',
      });
    }
    if (v.MFA_ENCRYPTION_KEY.toLowerCase() === DEV_MFA_ENCRYPTION_KEY) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['MFA_ENCRYPTION_KEY'],
        message: 'valor de desenvolvimento não pode ser usado em produção',
      });
    }
  });

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const problemas = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  console.error(`Configuração inválida. Verifique o .env:\n${problemas}`);
  process.exit(1);
}

export const env = parsed.data;
export const isProduction = env.NODE_ENV === 'production';

export const cookieSecure: boolean = env.COOKIE_SECURE ?? isProduction;

if (isProduction && !cookieSecure) {
  console.warn('AVISO: COOKIE_SECURE=false em produção: os cookies de sessão trafegarão também sem HTTPS.');
}
