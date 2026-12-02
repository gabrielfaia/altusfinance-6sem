import { Router } from 'express';
import { requirePermission, usuarioAutenticado } from '../../middlewares/auth';
import { idParamSchema } from '../../lib/schemas';
import { auditContext } from '../audit/audit.service';
import { sugerirCategoria } from '../categories/categorization.service';
import { listarTransacoesQuerySchema, sugerirCategoriaQuerySchema, transacaoInputSchema } from './transactions.schemas';
import {
  atualizarTransacao,
  criarTransacao,
  excluirTransacao,
  listarTransacoes,
  obterTransacao,
} from './transactions.service';

export const transactionsRoutes = Router();

const podeRegistrar = requirePermission('transacoes:registrar');

transactionsRoutes.get('/', async (req, res) => {
  const query = listarTransacoesQuerySchema.parse(req.query);
  res.json(await listarTransacoes(query));
});

// Antes de "/:id" para não ser capturada como id.
transactionsRoutes.get('/suggest-category', podeRegistrar, async (req, res) => {
  const { descricao, tipo } = sugerirCategoriaQuerySchema.parse(req.query);
  res.json({ sugestao: await sugerirCategoria(descricao, tipo) });
});

transactionsRoutes.get('/:id', async (req, res) => {
  const id = idParamSchema.parse(req.params.id);
  res.json(await obterTransacao(id));
});

transactionsRoutes.post('/', podeRegistrar, async (req, res) => {
  const input = transacaoInputSchema.parse(req.body);
  const criada = await criarTransacao(input, usuarioAutenticado(req), auditContext(req));
  res.status(201).json(criada);
});

transactionsRoutes.put('/:id', podeRegistrar, async (req, res) => {
  const id = idParamSchema.parse(req.params.id);
  const input = transacaoInputSchema.parse(req.body);
  res.json(await atualizarTransacao(id, input, usuarioAutenticado(req), auditContext(req)));
});

transactionsRoutes.delete('/:id', podeRegistrar, async (req, res) => {
  const id = idParamSchema.parse(req.params.id);
  await excluirTransacao(id, usuarioAutenticado(req), auditContext(req));
  res.status(204).end();
});
