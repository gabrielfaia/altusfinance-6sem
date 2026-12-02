import { Router } from 'express';
import { idParamSchema } from '../../lib/schemas';
import { listarAuditoriaQuerySchema } from './audit.schemas';
import { listarAuditoria, obterLogAuditoria } from './audit.query';

export const auditRoutes = Router();

auditRoutes.get('/', async (req, res) => {
  const query = listarAuditoriaQuerySchema.parse(req.query);
  res.json(await listarAuditoria(query));
});

auditRoutes.get('/:id', async (req, res) => {
  res.json(await obterLogAuditoria(idParamSchema.parse(req.params.id)));
});
