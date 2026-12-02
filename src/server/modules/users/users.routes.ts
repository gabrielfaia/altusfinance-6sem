import { Router } from 'express';
import { usuarioAutenticado } from '../../middlewares/auth';
import { idParamSchema } from '../../lib/schemas';
import { auditContext } from '../audit/audit.service';
import { anonimizarUsuarioSchema, atualizarUsuarioSchema, criarUsuarioSchema, listarUsuariosQuerySchema } from './users.schemas';
import {
  anonimizarUsuario,
  atualizarUsuario,
  criarUsuario,
  desativarUsuario,
  desbloquearUsuario,
  listarUsuarios,
  obterUsuario,
  reativarUsuario,
  redefinirSenha,
  resetarMfa,
} from './users.service';

export const usersRoutes = Router();

usersRoutes.get('/', async (req, res) => {
  const query = listarUsuariosQuerySchema.parse(req.query);
  res.json(await listarUsuarios(query));
});

usersRoutes.get('/:id', async (req, res) => {
  res.json(await obterUsuario(idParamSchema.parse(req.params.id)));
});

usersRoutes.post('/', async (req, res) => {
  const input = criarUsuarioSchema.parse(req.body);
  res.status(201).json(await criarUsuario(input, usuarioAutenticado(req), auditContext(req)));
});

usersRoutes.put('/:id', async (req, res) => {
  const id = idParamSchema.parse(req.params.id);
  const input = atualizarUsuarioSchema.parse(req.body);
  res.json(await atualizarUsuario(id, input, usuarioAutenticado(req), auditContext(req)));
});

usersRoutes.post('/:id/desativar', async (req, res) => {
  const id = idParamSchema.parse(req.params.id);
  res.json(await desativarUsuario(id, usuarioAutenticado(req), auditContext(req)));
});

usersRoutes.post('/:id/reativar', async (req, res) => {
  const id = idParamSchema.parse(req.params.id);
  res.json(await reativarUsuario(id, usuarioAutenticado(req), auditContext(req)));
});

usersRoutes.post('/:id/redefinir-senha', async (req, res) => {
  const id = idParamSchema.parse(req.params.id);
  res.json(await redefinirSenha(id, usuarioAutenticado(req), auditContext(req)));
});

usersRoutes.post('/:id/desbloquear', async (req, res) => {
  const id = idParamSchema.parse(req.params.id);
  res.json(await desbloquearUsuario(id, usuarioAutenticado(req), auditContext(req)));
});

usersRoutes.post('/:id/anonimizar', async (req, res) => {
  const id = idParamSchema.parse(req.params.id);
  anonimizarUsuarioSchema.parse(req.body ?? {});
  res.json(await anonimizarUsuario(id, usuarioAutenticado(req), auditContext(req)));
});

usersRoutes.post('/:id/resetar-mfa', async (req, res) => {
  const id = idParamSchema.parse(req.params.id);
  res.json(await resetarMfa(id, usuarioAutenticado(req), auditContext(req)));
});
