import { Link } from 'react-router-dom';
import { PageHeader } from '../components/layout/PageHeader';
import { Card } from '../components/ui';
import { useAuth } from '../auth/AuthContext';
import { PERFIL_LABEL } from '../types/domain';

export function ForbiddenPage() {
  const { user } = useAuth();
  return (
    <>
      <PageHeader title="Acesso não permitido" subtitle="Erro 403 · princípio do menor privilégio" />
      <Card>
        <p className="forbidden__text">
          {user ? `O perfil ${PERFIL_LABEL[user.perfil]} não tem acesso a esta área.` : 'Você não tem acesso a esta área.'}{' '}
          Se precisar dela, fale com o administrador do sistema.
        </p>
        <Link to="/">Voltar para o Dashboard</Link>
      </Card>
    </>
  );
}
