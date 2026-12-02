import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { Logo } from '../components/layout/Logo';
import { Card } from '../components/ui';
import { useAuth } from '../auth/AuthContext';

export function PrivacidadePage() {
  const { status } = useAuth();
  const logado = status === 'authenticated';

  return (
    <div className="auth-page">
      <header className="auth-page__brand">
        <Logo className="auth-page__logo" />
      </header>

      <main className="auth-page__main">
        <Card as="article" className="politica" aria-labelledby="politica-titulo">
          <h1 id="politica-titulo">Política de Privacidade</h1>
          <p className="politica__meta">Altus Finance · versão 1.0 · vigente desde 12/11/2026</p>

          <p>
            O Altus Finance é um sistema de gestão financeira usado internamente por empresas (PMEs, MEIs e startups).
            Esta política explica quais dados pessoais o sistema trata, para quê, por quanto tempo e como você exerce os
            seus direitos previstos na Lei Geral de Proteção de Dados (LGPD, Lei nº 13.709/2018).
          </p>

          <h2>1. Quem é responsável pelos dados</h2>
          <p>
            A <strong>empresa que utiliza o Altus Finance</strong> é a controladora dos dados: é ela quem cadastra os
            usuários e decide como o sistema é usado. O <strong>administrador do sistema</strong> da empresa é o canal de
            atendimento aos titulares e atua como encarregado, salvo se a empresa indicar outra pessoa. Este é um
            projeto acadêmico; em uso real, a empresa deve publicar aqui o nome e o contato do encarregado.
          </p>

          <h2>2. Quais dados são tratados e por quê</h2>
          <div className="politica__tabela">
            <table>
              <thead>
                <tr>
                  <th scope="col">Dados</th>
                  <th scope="col">Finalidade</th>
                  <th scope="col">Base legal (LGPD, art. 7º)</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Nome, e-mail corporativo, perfil de acesso (Administrador, Gestor ou Financeiro) e situação da conta</td>
                  <td>Identificar quem usa o sistema e liberar só o que cada perfil pode fazer</td>
                  <td>Execução de contrato (inciso V) e legítimo interesse da empresa (inciso IX)</td>
                </tr>
                <tr>
                  <td>
                    Credenciais: senha (guardada só como hash bcrypt), segredo da verificação em duas etapas (cifrado) e
                    códigos de recuperação (guardados só como hash)
                  </td>
                  <td>Autenticar o usuário com segurança; o MFA é obrigatório para Administradores</td>
                  <td>Legítimo interesse (inciso IX) e dever de segurança (art. 46)</td>
                </tr>
                <tr>
                  <td>
                    Registros de auditoria: data e hora, ação realizada, registro afetado (com os valores antes e depois),
                    e-mail informado nas tentativas de login, endereço IP e navegador (User-Agent)
                  </td>
                  <td>Segurança, prevenção a fraudes e rastreabilidade das operações financeiras</td>
                  <td>
                    Legítimo interesse (inciso IX) e cumprimento de obrigação legal (inciso II), como a guarda de
                    registros de acesso a aplicações (Marco Civil da Internet, art. 15)
                  </td>
                </tr>
                <tr>
                  <td>Último acesso e tentativas de login inválidas (para o bloqueio temporário após 5 erros)</td>
                  <td>Proteger a conta contra tentativas de adivinhar a senha</td>
                  <td>Legítimo interesse (inciso IX)</td>
                </tr>
                <tr>
                  <td>
                    Dados financeiros da empresa (transações, contas a pagar e a receber, nomes de clientes e
                    fornecedores, metas e relatórios)
                  </td>
                  <td>Gestão financeira da empresa (finalidade principal do sistema)</td>
                  <td>Execução de contrato (inciso V) e cumprimento de obrigações legais e fiscais (inciso II)</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p>
            <strong>Cookies:</strong> o sistema usa apenas cookies estritamente necessários: o de sessão
            (<code>altus_session</code>) e o da etapa de verificação em duas etapas (<code>altus_mfa</code>). Eles são
            inacessíveis a scripts da página (httpOnly) e não servem para publicidade ou estatísticas. Não usamos
            ferramentas de análise, rastreamento ou anúncios.
          </p>
          <p>
            Não há decisões automatizadas sobre pessoas. A categorização automática atua só sobre lançamentos
            financeiros (sugere a categoria a partir da descrição).
          </p>

          <h2>3. Compartilhamento</h2>
          <p>
            O Altus Finance <strong>não vende nem compartilha</strong> dados pessoais com terceiros e não os envia para
            fora do servidor da empresa. Se a empresa contratar hospedagem para o sistema, o provedor atua apenas como
            operador, seguindo as instruções da empresa. Os dados só serão entregues a autoridades quando houver
            obrigação legal ou ordem judicial.
          </p>

          <h2>4. Por quanto tempo é guardado</h2>
          <ul>
            <li>
              <strong>IP e navegador nos registros de auditoria:</strong> 180 dias (prazo configurável pela empresa).
              Depois disso, a rotina de retenção executada pelo administrador apaga esses dois campos; o registro do
              evento permanece.
            </li>
            <li>
              <strong>Registros de auditoria (sem IP e navegador) e dados financeiros:</strong> enquanto a empresa usar o
              sistema, pela rastreabilidade das operações e pelos prazos legais (por exemplo, fiscais). A exclusão
              definitiva segue a política de guarda de documentos da empresa.
            </li>
            <li>
              <strong>Cadastro do usuário:</strong> enquanto a pessoa precisar de acesso. Usuários não são excluídos,
              apenas desativados (para manter o histórico). Depois da desativação, o administrador pode
              <strong> anonimizar</strong> o cadastro: nome e e-mail são trocados por valores anônimos e, nos registros de
              auditoria daquela pessoa, o e-mail, o IP e o navegador são removidos. As operações feitas por ela continuam
              registradas, com a referência anônima.
            </li>
            <li>
              <strong>Cópias de segurança (backup):</strong> a empresa mantém um número limitado de backups recentes
              (padrão: os 7 mais recentes). Um dado anonimizado ou removido pode continuar em um backup antigo até que ele
              seja substituído.
            </li>
          </ul>

          <h2>5. Como os dados são protegidos</h2>
          <ul>
            <li>Senhas guardadas só como hash bcrypt; bloqueio temporário após 5 tentativas inválidas.</li>
            <li>Verificação em duas etapas obrigatória para Administradores, com segredo cifrado (AES-256-GCM).</li>
            <li>Sessão em cookie inacessível a scripts, encerrada no servidor ao sair, trocar a senha ou mudar de perfil.</li>
            <li>Acesso por perfil, conferido no servidor em todas as operações (princípio do menor privilégio).</li>
            <li>Toda alteração de dados financeiros e de usuários fica registrada na auditoria, com antes e depois.</li>
            <li>Respostas da API não são guardadas em cache do navegador; em produção, o acesso deve ser feito por HTTPS.</li>
          </ul>
          <p>
            Nenhum sistema é totalmente imune a incidentes. Se houver um incidente de segurança com risco aos titulares,
            a empresa deve comunicá-lo aos afetados e à ANPD, como prevê o art. 48 da LGPD.
          </p>

          <h2>6. Seus direitos (LGPD, art. 18)</h2>
          <ul>
            <li>
              <strong>Confirmação, acesso e portabilidade:</strong> em <em>Meu perfil</em> (ícone no topo da tela), você
              vê seus dados e baixa um arquivo JSON com seus dados cadastrais e o histórico de eventos de auditoria ligados
              a você.
            </li>
            <li>
              <strong>Correção:</strong> peça ao administrador do sistema para corrigir nome, e-mail ou perfil.
            </li>
            <li>
              <strong>Anonimização, bloqueio ou eliminação:</strong> ao deixar de usar o sistema, peça ao administrador a
              desativação e a anonimização do seu cadastro. Registros exigidos por lei ou necessários à rastreabilidade
              das operações financeiras podem ser mantidos, sem identificar você (art. 16).
            </li>
            <li>
              <strong>Informação sobre compartilhamento:</strong> não há compartilhamento com terceiros (seção 3).
            </li>
            <li>
              <strong>Oposição e revisão:</strong> você pode se opor a um tratamento que considere irregular. O sistema
              não toma decisões automatizadas sobre pessoas.
            </li>
          </ul>
          <p>
            O sistema não usa o consentimento como base legal; por isso não há consentimento a revogar. Os pedidos são
            atendidos pelo administrador do sistema da empresa. Você também pode apresentar reclamação à Autoridade
            Nacional de Proteção de Dados (ANPD).
          </p>

          <h2>7. Alterações desta política</h2>
          <p>
            Mudanças relevantes serão publicadas nesta página, com nova versão e data. Ao continuar usando o sistema
            depois de uma alteração, você terá acesso à versão atualizada aqui.
          </p>

          <Link to={logado ? '/meu-perfil' : '/login'} className="politica__voltar">
            <ArrowLeft size={18} aria-hidden="true" />
            {logado ? 'Voltar para Meu perfil' : 'Voltar para o login'}
          </Link>
        </Card>
      </main>

      <footer className="auth-page__footer">© 2026 Altus Finance · Projeto acadêmico</footer>
    </div>
  );
}
