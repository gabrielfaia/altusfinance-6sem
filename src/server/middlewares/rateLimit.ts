import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env';
import { AppError } from '../errors/AppError';

// Desligado em NODE_ENV=test para não interferir nos testes de integração.
export const authRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: () => env.NODE_ENV === 'test',
  handler: (_req, _res, next) => {
    next(
      new AppError(
        429,
        'TOO_MANY_REQUESTS',
        'Muitas tentativas a partir deste dispositivo. Aguarde alguns minutos e tente novamente.',
      ),
    );
  },
});
