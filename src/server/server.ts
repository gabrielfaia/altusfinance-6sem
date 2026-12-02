import { env } from './config/env';
import { createApp } from './app';
import { prisma } from './lib/prisma';
import { logger, serializeError } from './lib/logger';

const app = createApp();

const server = app.listen(env.API_PORT, () => {
  logger.info(`API Altus Finance ouvindo em http://localhost:${env.API_PORT}/api`, {
    env: env.NODE_ENV,
    corsOrigin: env.CORS_ORIGIN,
  });
});

server.on('error', (err) => {
  logger.error('Falha ao iniciar o servidor HTTP', { err: serializeError(err) });
  process.exit(1);
});

async function shutdown(signal: string): Promise<void> {
  logger.info(`Recebido ${signal}, encerrando...`);
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
  // Força a saída se conexões pendentes travarem o encerramento.
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

process.on('unhandledRejection', (reason) => {
  logger.error('Promise rejeitada sem tratamento', { err: serializeError(reason) });
});

process.on('uncaughtException', (err) => {
  logger.error('Exceção não capturada, encerrando processo', { err: serializeError(err) });
  process.exit(1);
});
