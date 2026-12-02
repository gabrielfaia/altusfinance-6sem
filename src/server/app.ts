import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { env } from './config/env';
import { requestId } from './middlewares/requestId';
import { notFound } from './middlewares/notFound';
import { errorHandler } from './middlewares/errorHandler';
import { apiRoutes } from './routes';
import { AppError } from './errors/AppError';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  // Atrás de proxy reverso, req.ip passa a vir de X-Forwarded-For (auditoria e rate limit).
  if (env.TRUST_PROXY > 0) app.set('trust proxy', env.TRUST_PROXY);
  app.use(requestId);
  app.use(helmet());

  // credentials: true é necessário para o cookie httpOnly de sessão.
  app.use(
    cors({
      origin(origin, callback) {
        // Requisições sem Origin (curl, health checks, mesma origem) são permitidas.
        if (!origin || env.CORS_ORIGIN.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(AppError.forbidden(`Origem não permitida pelo CORS: ${origin}`));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
      allowedHeaders: ['Content-Type', 'X-Request-Id'],
      // Content-Disposition: o front lê o nome do arquivo nos downloads de relatórios.
      exposedHeaders: ['X-Request-Id', 'Content-Disposition'],
      maxAge: 600,
    }),
  );

  app.use(express.json({ limit: env.JSON_BODY_LIMIT }));
  app.use(cookieParser());

  // Nada da API vai para cache: respostas trazem dados pessoais, segredo de MFA e senhas temporárias.
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use('/api', apiRoutes);

  // Em produção a própria API serve o build do Vite (dist/client).
  const pastaTelas = path.resolve(__dirname, '..', 'client');
  const indexTelas = path.join(pastaTelas, 'index.html');
  if (env.NODE_ENV === 'production' && fs.existsSync(indexTelas)) {
    // Arquivos com hash no nome (assets/) podem ficar em cache; o index.html não.
    app.use(express.static(pastaTelas, { index: false, maxAge: '7d', immutable: true }));
    // Rotas do React Router: devolve o index.html, menos para /api.
    app.get(/^\/(?!api(?:\/|$)).*/, (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexTelas);
    });
  }

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
