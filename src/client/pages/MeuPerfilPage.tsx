import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, FileText, KeyRound, ShieldAlert, ShieldCheck } from 'lucide-react';
import { PageHeader } from '../components/layout/PageHeader';
import { Alert, Badge, Button, Card } from '../components/ui';
import { useAuth } from '../auth/AuthContext';
import { baixarArquivo, mensagemDeErro } from '../lib/api';
import { PERFIL_LABEL, type Permissao } from '../types/domain';

const PERMISSAO_LABEL: Record<Permissao, string> = {
  'dashboard:visualizar': 'Ver o dashboard e o fluxo de caixa',
  'transacoes:consultar': 'Consultar transações',
  'transacoes:registrar': 'Registrar, editar e excluir transações',
  'categorias:gerenciar': 'Gerenciar categorias e regras de categorização',
  'contas:gerenciar': 'Gerenciar contas a pagar e a receber',
  'relatorios:visualizar': 'Visualizar relatórios',
  'relatorios:gerar': 'Gerar e exportar relatórios (PDF/Excel)',
  'relatorios:aprovar': 'Aprovar ou rejeitar relatórios',
  'metas:visualizar': 'Acompanhar metas e indicadores',
  'metas:gerenciar': 'Definir e arquivar metas',
  'usuarios:gerenciar': 'Gerenciar usuários e perfis',
  'auditoria:consultar': 'Consultar os logs de auditoria',
};

export function MeuPerfilPage() {
  const { user } = useAuth();
  const [exportando, setExportando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [exportado, setExportado] = useState<string | null>(null);

  if (!user) return null;

  async function exportar() {
    setExportando(true);
    setErro(null);
    setExportado(null);
    try {
      const nome = await baixarArquivo('/auth/meus-dados', `altus-meus-dados-${user?.id ?? ''}.json`);
      setExportado(nome);
    } catch (err) {
      setErro(mensagemDeErro(err, 'Não foi possível exportar os seus dados. Tente novamente.'));
    } finally {
      setExportando(false);
    }
  }

  return (
    <>
      <PageHeader title="Meu perfil" subtitle="Seus dados pessoais no Altus Finance e como exercer os seus direitos (LGPD)" />

      <div className="page-stack perfil">
        <Card title="Dados pessoais">
          <dl className="perfil__dados">
            <div>
              <dt>Nome</dt>
              <dd>{user.nome}</dd>
            </div>
            <div>
              <dt>E-mail</dt>
              <dd>{user.email}</dd>
            </div>
            <div>
              <dt>Perfil de acesso</dt>
              <dd>{PERFIL_LABEL[user.perfil]}</dd>
            </div>
            <div>
              <dt>Verificação em duas etapas</dt>
              <dd>
                {user.mfaAtivo ? (
                  <Badge variant="success">
                    <ShieldCheck size={14} aria-hidden="true" />
                    Ativa
                  </Badge>
                ) : (
                  <Badge variant="neutral">
                    <ShieldAlert size={14} aria-hidden="true" />
                    {user.perfil === 'ADMIN' ? 'Pendente' : 'Não exigida para este perfil'}
                  </Badge>
                )}
              </dd>
            </div>
          </dl>
          <p className="text-muted perfil__nota">
            Nome, e-mail e perfil são mantidos pelo administrador do sistema. Se algum dado estiver incorreto, peça a
            correção a ele.
          </p>
          <div className="perfil__acoes">
            <Link to="/trocar-senha" className="btn btn--secondary">
              <KeyRound size={18} aria-hidden="true" />
              Alterar senha
            </Link>
          </div>
        </Card>

        <Card title="O que você pode fazer no sistema">
          <ul className="perfil__permissoes">
            {user.permissoes.map((p) => (
              <li key={p}>{PERMISSAO_LABEL[p] ?? p}</li>
            ))}
          </ul>
        </Card>

        <Card title="Exportar meus dados">
          <p>
            Baixe um arquivo JSON com os seus dados cadastrais, as suas permissões, a quantidade de registros que você
            criou e o histórico de eventos de auditoria ligados a você (acessos, alterações, exportações), com data, IP
            e navegador.
          </p>
          <p className="text-muted perfil__nota">
            Por segurança, o arquivo não traz senha, segredo do MFA nem códigos de recuperação. A exportação fica
            registrada na auditoria.
          </p>
          <div className="perfil__acoes">
            <Button onClick={() => void exportar()} loading={exportando}>
              <Download size={18} aria-hidden="true" />
              {exportando ? 'Exportando…' : 'Exportar meus dados (JSON)'}
            </Button>
          </div>
          <div aria-live="polite">
            {exportado && <Alert variant="success">Arquivo “{exportado}” baixado.</Alert>}
            {erro && <Alert variant="danger">{erro}</Alert>}
          </div>
        </Card>

        <Card title="Seus direitos">
          <p>
            Você pode pedir a correção de dados, informações sobre o uso deles e, quando deixar de usar o sistema, a
            anonimização dos seus dados pessoais. Os pedidos são feitos ao administrador do sistema da sua empresa, que
            atende como encarregado.
          </p>
          <div className="perfil__acoes">
            <Link to="/privacidade" className="btn btn--outline">
              <FileText size={18} aria-hidden="true" />
              Ler a Política de Privacidade
            </Link>
          </div>
        </Card>
      </div>
    </>
  );
}
