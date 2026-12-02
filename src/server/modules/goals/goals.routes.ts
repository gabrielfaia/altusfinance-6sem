import { Router } from 'express';
import { requirePermission, usuarioAutenticado } from '../../middlewares/auth';
import { idParamSchema } from '../../lib/schemas';
import { auditContext } from '../audit/audit.service';
import { dashboardQuerySchema } from '../dashboard/dashboard.schemas';
import { obterIndicadores } from './goals.calculo';
import { listarMetasQuerySchema, metaInputSchema } from './goals.schemas';
import { alterarArquivamento, atualizarMeta, criarMeta, listarMetas, obterMeta } from './goals.service';

export const goalsRoutes = Router();

const podeGerenciar = requirePermission('metas:gerenciar');

goalsRoutes.get('/indicadores', async (req, res) => {
  const { mes } = dashboardQuerySchema.parse(req.query);
  res.json(await obterIndicadores(mes));
});

goalsRoutes.get('/', async (req, res) => {
  const query = listarMetasQuerySchema.parse(req.query);
  res.json(await listarMetas(query));
});

goalsRoutes.get('/:id', async (req, res) => {
  const id = idParamSchema.parse(req.params.id);
  res.json(await obterMeta(id));
});

goalsRoutes.post('/', podeGerenciar, async (req, res) => {
  const input = metaInputSchema.parse(req.body);
  res.status(201).json(await criarMeta(input, usuarioAutenticado(req), auditContext(req)));
});

goalsRoutes.put('/:id', podeGerenciar, async (req, res) => {
  const id = idParamSchema.parse(req.params.id);
  const input = metaInputSchema.parse(req.body);
  res.json(await atualizarMeta(id, input, usuarioAutenticado(req), auditContext(req)));
});

goalsRoutes.post('/:id/arquivar', podeGerenciar, async (req, res) => {
  const id = idParamSchema.parse(req.params.id);
  res.json(await alterarArquivamento(id, true, usuarioAutenticado(req), auditContext(req)));
});

goalsRoutes.post('/:id/reativar', podeGerenciar, async (req, res) => {
  const id = idParamSchema.parse(req.params.id);
  res.json(await alterarArquivamento(id, false, usuarioAutenticado(req), auditContext(req)));
});
