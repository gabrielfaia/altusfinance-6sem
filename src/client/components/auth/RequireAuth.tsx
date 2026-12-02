import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../../auth/AuthContext';
import { Button } from '../ui';
import { FullPageStatus } from './FullPageStatus';

export function RequireAuth() {
  const { status, user, error, refresh } = useAuth();
  const location = useLocation();

  if (status === 'loading') {
    return <FullPageStatus busy>Verificando sua sessão…</FullPageStatus>;
  }

  if (status === 'error') {
    return (
      <FullPageStatus>
        <p className="full-status__title">Não foi possível conectar ao servidor</p>
        <p className="text-muted">{error}</p>
        <Button onClick={() => void refresh()}>Tentar novamente</Button>
      </FullPageStatus>
    );
  }

  if (status === 'unauthenticated') {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }

  if (user?.trocarSenha && location.pathname !== '/trocar-senha') {
    return <Navigate to="/trocar-senha" replace state={{ from: location.pathname + location.search }} />;
  }

  return <Outlet />;
}
