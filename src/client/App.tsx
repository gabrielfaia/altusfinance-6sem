import type { ReactNode } from 'react';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import { AuthProvider } from './auth/AuthContext';
import { RequireAuth } from './components/auth/RequireAuth';
import { RequirePermission } from './components/auth/RequirePermission';
import { AppLayout } from './components/layout/AppLayout';
import { DashboardPage } from './pages/DashboardPage';
import { FluxoCaixaPage } from './pages/FluxoCaixaPage';
import { TransacoesPage } from './pages/TransacoesPage';
import { NovaTransacaoPage } from './pages/NovaTransacaoPage';
import { CategoriasPage } from './pages/CategoriasPage';
import { ContasPage } from './pages/ContasPage';
import { RelatoriosPage } from './pages/RelatoriosPage';
import { MetasPage } from './pages/MetasPage';
import { UsuariosPage } from './pages/UsuariosPage';
import { AuditoriaPage } from './pages/AuditoriaPage';
import { LoginPage } from './pages/LoginPage';
import { MfaPage } from './pages/MfaPage';
import { TrocarSenhaPage } from './pages/TrocarSenhaPage';
import { PrivacidadePage } from './pages/PrivacidadePage';
import { MeuPerfilPage } from './pages/MeuPerfilPage';
import { NotFoundPage } from './pages/NotFoundPage';
import type { Permissao } from './types/domain';

const guard = (permissao: Permissao, page: ReactNode) => <RequirePermission permissao={permissao}>{page}</RequirePermission>;

const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  { path: '/login/mfa', element: <MfaPage /> },
  { path: '/privacidade', element: <PrivacidadePage /> },

  {
    element: <RequireAuth />,
    children: [
      // Fora do AppLayout: obrigatória enquanto a senha for temporária.
      { path: '/trocar-senha', element: <TrocarSenhaPage /> },
      {
        path: '/',
        element: <AppLayout />,
        children: [
          { index: true, element: guard('dashboard:visualizar', <DashboardPage />) },
          { path: 'fluxo-caixa', element: guard('dashboard:visualizar', <FluxoCaixaPage />) },
          { path: 'transacoes', element: guard('transacoes:consultar', <TransacoesPage />) },
          { path: 'transacoes/nova', element: guard('transacoes:registrar', <NovaTransacaoPage />) },
          { path: 'transacoes/:id/editar', element: guard('transacoes:registrar', <NovaTransacaoPage />) },
          { path: 'transacoes/categorias', element: guard('categorias:gerenciar', <CategoriasPage />) },
          { path: 'contas', element: guard('contas:gerenciar', <ContasPage />) },
          { path: 'relatorios', element: guard('relatorios:visualizar', <RelatoriosPage />) },
          { path: 'metas', element: guard('metas:visualizar', <MetasPage />) },
          { path: 'usuarios', element: guard('usuarios:gerenciar', <UsuariosPage />) },
          { path: 'auditoria', element: guard('auditoria:consultar', <AuditoriaPage />) },
          { path: 'meu-perfil', element: <MeuPerfilPage /> },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
]);

export function App() {
  return (
    <AuthProvider>
      <RouterProvider router={router} />
    </AuthProvider>
  );
}
