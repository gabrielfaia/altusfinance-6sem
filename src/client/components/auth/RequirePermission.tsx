import type { ReactNode } from 'react';
import { useAuth } from '../../auth/AuthContext';
import type { Permissao } from '../../types/domain';
import { ForbiddenPage } from '../../pages/ForbiddenPage';

interface RequirePermissionProps {
  permissao: Permissao;
  children: ReactNode;
}

export function RequirePermission({ permissao, children }: RequirePermissionProps) {
  const { hasPermission } = useAuth();
  return hasPermission(permissao) ? <>{children}</> : <ForbiddenPage />;
}
