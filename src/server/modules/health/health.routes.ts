import { Router } from 'express';
import { prisma } from '../../lib/prisma';
import { logger, serializeError } from '../../lib/logger';

export const healthRoutes = Router();

const DB_TIMEOUT_MS = 3000;

healthRoutes.get('/', async (req, res) => {
  const startedAt = Date.now();
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      prisma.$queryRaw`SELECT 1`,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Timeout de ${DB_TIMEOUT_MS}ms ao consultar o banco`)), DB_TIMEOUT_MS);
      }),
    ]);
    res.json({
      status: 'ok',
      database: 'up',
      latencyMs: Date.now() - startedAt,
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    logger.error('Health check: banco de dados inacessível', { requestId: req.requestId, err: serializeError(err) });
    res.status(503).json({
      status: 'degraded',
      database: 'down',
      message: 'Banco de dados inacessível.',
      timestamp: new Date().toISOString(),
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
});
