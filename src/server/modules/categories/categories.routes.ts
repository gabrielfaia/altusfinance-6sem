import { Router } from 'express';
import { requirePermission, usuarioAutenticado } from '../../middlewares/auth';
import { idParamSchema } from '../../lib/schemas';
import { auditContext } from '../audit/audit.service';
import {
  atualizarCategoriaSchema,
  criarCategoriaSchema,
  criarRegraSchema,
  listarCategoriasQuerySchema,
} from './categories.schemas';
import {
  atualizarCategoria,
  criarCategoria,
  criarRegra,
  excluirCategoria,
  excluirRegra,
  listarCategorias,
  listarRegras,
} from './categories.service';

export const categoriesRoutes = Router();

const podeGerenciar = requirePermission('categorias:gerenciar');

categoriesRoutes.get('/', async (req, res) => {
  const filtro = listarCategoriasQuerySchema.parse(req.query);
  res.json({ itens: await listarCategorias(filtro) });
});

categoriesRoutes.post('/', podeGerenciar, async (req, res) => {
  const input = criarCategoriaSchema.parse(req.body);
  res.status(201).json(await criarCategoria(input, usuarioAutenticado(req), auditContext(req)));
});

categoriesRoutes.put('/:id', podeGerenciar, async (req, res) => {
  const id = idParamSchema.parse(req.params.id);
  const input = atualizarCategoriaSchema.parse(req.body);
  res.json(await atualizarCategoria(id, input, usuarioAutenticado(req), auditContext(req)));
});

categoriesRoutes.delete('/:id', podeGerenciar, async (req, res) => {
  const id = idParamSchema.parse(req.params.id);
  await excluirCategoria(id, usuarioAutenticado(req), auditContext(req));
  res.status(204).end();
});

categoriesRoutes.get('/:id/rules', podeGerenciar, async (req, res) => {
  const id = idParamSchema.parse(req.params.id);
  res.json({ itens: await listarRegras(id) });
});

categoriesRoutes.post('/:id/rules', podeGerenciar, async (req, res) => {
  const id = idParamSchema.parse(req.params.id);
  const input = criarRegraSchema.parse(req.body);
  res.status(201).json(await criarRegra(id, input, usuarioAutenticado(req), auditContext(req)));
});

categoriesRoutes.delete('/:id/rules/:ruleId', podeGerenciar, async (req, res) => {
  const id = idParamSchema.parse(req.params.id);
  const ruleId = idParamSchema.parse(req.params.ruleId);
  await excluirRegra(id, ruleId, usuarioAutenticado(req), auditContext(req));
  res.status(204).end();
});
