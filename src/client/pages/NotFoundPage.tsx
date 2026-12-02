import { Link } from 'react-router-dom';
import { PageHeader } from '../components/layout/PageHeader';
import { Card } from '../components/ui';

export function NotFoundPage() {
  return (
    <>
      <PageHeader title="Página não encontrada" subtitle="O endereço acessado não existe." />
      <Card>
        <Link to="/">Voltar para o Dashboard</Link>
      </Card>
    </>
  );
}
