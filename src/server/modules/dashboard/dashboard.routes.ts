import { Router } from 'express';
import { dashboardQuerySchema, fluxoCaixaQuerySchema } from './dashboard.schemas';
import { obterDashboard, obterFluxoCaixa } from './dashboard.service';

export const dashboardRoutes = Router();

dashboardRoutes.get('/', async (req, res) => {
  const query = dashboardQuerySchema.parse(req.query);
  res.json(await obterDashboard(query));
});

dashboardRoutes.get('/fluxo-caixa', async (req, res) => {
  const query = fluxoCaixaQuerySchema.parse(req.query);
  res.json(await obterFluxoCaixa(query));
});
