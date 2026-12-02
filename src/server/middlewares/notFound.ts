import type { RequestHandler } from 'express';
import { AppError } from '../errors/AppError';

export const notFound: RequestHandler = (req, _res, next) => {
  next(AppError.notFound(`Rota não encontrada: ${req.method} ${req.path}`));
};
