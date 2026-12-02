import { Router } from 'express';
import { usuarioAutenticado } from '../../middlewares/auth';
import { idParamSchema } from '../../lib/schemas';
import { auditContext } from '../audit/audit.service';
import { alertasQuerySchema, baixaInputSchema, contaInputSchema, listarContasQuerySchema } from './accounts.schemas';
import {
  alertasDeVencimento,
  atualizarConta,
  baixarConta,
  criarConta,
  estornarConta,
  excluirConta,
  listarContas,
  obterConta,
} from './accounts.service';

export const accountsRoutes = Router();

accountsRoutes.get('/', async (req, res) => {
  const query = listarContasQuerySchema.parse(req.query);
  res.json(await listarContas(query));
});

// Antes de "/:id" para não ser capturada como id.
accountsRoutes.get('/alertas', async (req, res) => {
  const { dias } = alertasQuerySchema.parse(req.query);
  res.json(await alertasDeVencimento(dias));
});

accountsRoutes.get('/:id', async (req, res) => {
  const id = idParamSchema.parse(req.params.id);
  res.json(await obterConta(id));
});

accountsRoutes.post('/', async (req, res) => {
  const input = contaInputSchema.parse(req.body);
  res.status(201).json(await criarConta(input, usuarioAutenticado(req), auditContext(req)));
});

accountsRoutes.put('/:id', async (req, res) => {
  const id = idParamSchema.parse(req.params.id);
  const input = contaInputSchema.parse(req.body);
  res.json(await atualizarConta(id, input, usuarioAutenticado(req), auditContext(req)));
});

accountsRoutes.delete('/:id', async (req, res) => {
  const id = idParamSchema.parse(req.params.id);
  await excluirConta(id, usuarioAutenticado(req), auditContext(req));
  res.status(204).end();
});

accountsRoutes.post('/:id/baixar', async (req, res) => {
  const id = idParamSchema.parse(req.params.id);
  const input = baixaInputSchema.parse(req.body);
  res.json(await baixarConta(id, input, usuarioAutenticado(req), auditContext(req)));
});

accountsRoutes.post('/:id/estornar', async (req, res) => {
  const id = idParamSchema.parse(req.params.id);
  res.json(await estornarConta(id, usuarioAutenticado(req), auditContext(req)));
});
