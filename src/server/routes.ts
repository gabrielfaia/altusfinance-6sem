import { Router } from 'express';
import { healthRoutes } from './modules/health/health.routes';
import { authRoutes } from './modules/auth/auth.routes';
import { usersRoutes } from './modules/users/users.routes';
import { transactionsRoutes } from './modules/transactions/transactions.routes';
import { categoriesRoutes } from './modules/categories/categories.routes';
import { accountsRoutes } from './modules/accounts/accounts.routes';
import { reportsRoutes } from './modules/reports/reports.routes';
import { goalsRoutes } from './modules/goals/goals.routes';
import { auditRoutes } from './modules/audit/audit.routes';
import { dashboardRoutes } from './modules/dashboard/dashboard.routes';
import { requireAuth, requirePermission } from './middlewares/auth';

export const apiRoutes = Router();

apiRoutes.use('/health', healthRoutes);
apiRoutes.use('/auth', authRoutes);

apiRoutes.use('/users', requireAuth, requirePermission('usuarios:gerenciar'), usersRoutes);
apiRoutes.use('/audit', requireAuth, requirePermission('auditoria:consultar'), auditRoutes);
apiRoutes.use('/dashboard', requireAuth, requirePermission('dashboard:visualizar'), dashboardRoutes);
apiRoutes.use('/transactions', requireAuth, requirePermission('transacoes:consultar'), transactionsRoutes);
apiRoutes.use('/categories', requireAuth, categoriesRoutes);
apiRoutes.use('/accounts', requireAuth, requirePermission('contas:gerenciar'), accountsRoutes);
apiRoutes.use('/reports', requireAuth, requirePermission('relatorios:visualizar'), reportsRoutes);
apiRoutes.use('/goals', requireAuth, requirePermission('metas:visualizar'), goalsRoutes);
