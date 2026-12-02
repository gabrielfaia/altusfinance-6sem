import { Router } from 'express';
import { requirePermission, usuarioAutenticado } from '../../middlewares/auth';
import { idParamSchema } from '../../lib/schemas';
import { auditContext } from '../audit/audit.service';
import { montarRelatorio } from './reports.data';
import { filtrosRelatorioSchema, gerarRelatorioSchema, listarRelatoriosQuerySchema, rejeitarSchema } from './reports.schemas';
import { decidirRelatorio, exportarRelatorio, gerarRelatorio, listarRelatorios, obterRelatorio } from './reports.service';

export const reportsRoutes = Router();

reportsRoutes.get('/dados', async (req, res) => {
  const filtros = filtrosRelatorioSchema.parse(req.query);
  res.json(await montarRelatorio(filtros));
});

reportsRoutes.get('/', async (req, res) => {
  const query = listarRelatoriosQuerySchema.parse(req.query);
  res.json(await listarRelatorios(query, usuarioAutenticado(req)));
});

reportsRoutes.post('/', requirePermission('relatorios:gerar'), async (req, res) => {
  const input = gerarRelatorioSchema.parse(req.body);
  res.status(201).json(await gerarRelatorio(input, usuarioAutenticado(req), auditContext(req)));
});

reportsRoutes.get('/:id', async (req, res) => {
  const id = idParamSchema.parse(req.params.id);
  res.json(await obterRelatorio(id, usuarioAutenticado(req)));
});

reportsRoutes.get('/:id/download', requirePermission('relatorios:gerar'), async (req, res) => {
  const id = idParamSchema.parse(req.params.id);
  const arquivo = await exportarRelatorio(id, usuarioAutenticado(req), auditContext(req));
  res.setHeader('Content-Type', arquivo.contentType);
  // Nome só com ASCII (gerado por slug): dispensa filename* e funciona em qualquer navegador.
  res.setHeader('Content-Disposition', `attachment; filename="${arquivo.nomeArquivo}"`);
  res.setHeader('Content-Length', String(arquivo.conteudo.length));
  res.end(arquivo.conteudo);
});

reportsRoutes.post('/:id/aprovar', requirePermission('relatorios:aprovar'), async (req, res) => {
  const id = idParamSchema.parse(req.params.id);
  res.json(await decidirRelatorio(id, 'APROVAR', usuarioAutenticado(req), auditContext(req)));
});

reportsRoutes.post('/:id/rejeitar', requirePermission('relatorios:aprovar'), async (req, res) => {
  const id = idParamSchema.parse(req.params.id);
  const { motivo } = rejeitarSchema.parse(req.body ?? {});
  res.json(await decidirRelatorio(id, 'REJEITAR', usuarioAutenticado(req), auditContext(req), motivo));
});
