import type { ErrorRequestHandler } from 'express';
import { Prisma } from '@prisma/client';
import { ZodError } from 'zod';
import { AppError } from '../errors/AppError';
import { logger, serializeError } from '../lib/logger';

interface ErrorBody {
  error: { code: string; message: string; details?: unknown; requestId: string };
}

interface HttpParserError {
  type?: string;
  status?: number;
}

function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;

  if (err instanceof ZodError) {
    return AppError.badRequest(
      'Dados inválidos. Verifique os campos informados.',
      err.issues.map((i) => ({ campo: i.path.join('.'), mensagem: i.message })),
    );
  }

  // Erros do body-parser (express.json)
  const parserErr = err as HttpParserError;
  if (parserErr?.type === 'entity.too.large') {
    return new AppError(413, 'PAYLOAD_TOO_LARGE', 'O corpo da requisição excede o tamanho permitido.');
  }
  if (parserErr?.type === 'entity.parse.failed') {
    return AppError.badRequest('JSON malformado no corpo da requisição.');
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    switch (err.code) {
      case 'P2002':
        return AppError.conflict('Já existe um registro com esses dados.', { campos: err.meta?.target });
      case 'P2025':
        return AppError.notFound('Registro não encontrado.');
      case 'P2003':
        return AppError.conflict('Operação viola um relacionamento entre registros.');
      default:
        break;
    }
  }

  if (err instanceof Prisma.PrismaClientInitializationError) {
    return new AppError(503, 'DATABASE_UNAVAILABLE', 'Banco de dados indisponível no momento. Tente novamente.');
  }

  return new AppError(500, 'INTERNAL_ERROR', 'Ocorreu um erro inesperado. Tente novamente em instantes.');
}

export const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
  const appError = toAppError(err);

  const meta = {
    requestId: req.requestId,
    method: req.method,
    path: req.originalUrl,
    status: appError.statusCode,
    code: appError.code,
  };

  // 5xx = falha do sistema: log completo com stack. 4xx = erro do cliente: aviso enxuto.
  if (appError.statusCode >= 500) {
    logger.error('Falha ao processar requisição', { ...meta, err: serializeError(err) });
  } else {
    logger.warn('Requisição rejeitada', { ...meta, message: appError.message });
  }

  // Resposta já iniciada: delega ao handler padrão do Express, que encerra a conexão.
  if (res.headersSent) {
    next(err);
    return;
  }

  const body: ErrorBody = {
    error: {
      code: appError.code,
      message: appError.message,
      requestId: req.requestId,
      ...(appError.details !== undefined ? { details: appError.details } : {}),
    },
  };
  res.status(appError.statusCode).json(body);
};
