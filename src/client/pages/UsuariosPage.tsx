import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Ban,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  KeyRound,
  Lock,
  LockOpen,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  UserX,
  Users,
} from 'lucide-react';
import { PageHeader } from '../components/layout/PageHeader';
import { Alert, Badge, Button, Card, ConfirmDialog, Input, MenuAcoes, Modal, Select, type ItemMenu } from '../components/ui';
import { useAuth } from '../auth/AuthContext';
import { errosPorCampo, mensagemDeErro } from '../lib/api';
import { formatarDataHora, formatarUltimoAcesso } from '../lib/format';
import { PALAVRA_ANONIMIZAR, usersApi, type ListaUsuarios, type StatusUsuario, type Usuario, type UsuarioComSenha } from '../lib/users';
import { PERFIL_LABEL, type Perfil } from '../types/domain';
import './transacoes.css';
import './admin.css';

const POR_PAGINA = 20;
const PERFIS: Perfil[] = ['ADMIN', 'GESTOR', 'FINANCEIRO'];
const OPCOES_PERFIL = PERFIS.map((p) => ({ value: p, label: PERFIL_LABEL[p] }));
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const DESCRICAO_PERFIL: Record<Perfil, string> = {
  ADMIN: 'Gerencia usuários e perfis, consulta logs e acessa todos os módulos.',
  GESTOR: 'Analisa dashboards, aprova relatórios e define metas.',
  FINANCEIRO: 'Registra transações, gerencia contas e gera relatórios.',
};

interface Filtros {
  busca?: string;
  perfil?: Perfil;
  status?: StatusUsuario;
  pagina: number;
}

function isPerfil(v: string | null): v is Perfil {
  return v === 'ADMIN' || v === 'GESTOR' || v === 'FINANCEIRO';
}

function lerFiltros(sp: URLSearchParams): Filtros {
  const perfil = sp.get('perfil');
  const status = sp.get('status');
  return {
    busca: sp.get('busca')?.trim() || undefined,
    perfil: isPerfil(perfil) ? perfil : undefined,
    status: status === 'ativo' || status === 'inativo' ? status : undefined,
    pagina: Math.max(1, Math.floor(Number(sp.get('pagina'))) || 1),
  };
}

type AcaoConfirmavel = 'desativar' | 'reativar' | 'redefinir' | 'desbloquear' | 'resetarMfa';

type Pendente = { tipo: 'perfil'; usuario: Usuario; perfil: Perfil } | { tipo: AcaoConfirmavel; usuario: Usuario };

type Formulario = { modo: 'novo' } | { modo: 'editar'; usuario: Usuario };

function SenhaTemporariaModal({ dados, titulo, onClose }: { dados: UsuarioComSenha | null; titulo: string; onClose: () => void }) {
  const [copiada, setCopiada] = useState(false);
  const [erroCopia, setErroCopia] = useState(false);

  useEffect(() => {
    setCopiada(false);
    setErroCopia(false);
  }, [dados]);

  async function copiar() {
    if (!dados) return;
    try {
      await navigator.clipboard.writeText(dados.senhaTemporaria);
      setCopiada(true);
      setErroCopia(false);
    } catch {
      setErroCopia(true);
    }
  }

  return (
    <Modal
      open={dados !== null}
      title={titulo}
      onClose={onClose}
      footer={<Button onClick={onClose}>Concluir</Button>}
    >
      {dados && (
        <>
          <p className="text-muted">
            Usuário: <strong className="dialog__destaque">{dados.usuario.nome}</strong> ({dados.usuario.email})
          </p>
          <div className="usr-senha">
            <code className="usr-senha__valor" aria-label="Senha temporária">
              {dados.senhaTemporaria}
            </code>
            <Button variant="secondary" size="sm" onClick={() => void copiar()}>
              {copiada ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
              {copiada ? 'Copiada' : 'Copiar'}
            </Button>
          </div>
          <span className="sr-only" role="status">
            {copiada ? 'Senha copiada para a área de transferência.' : ''}
          </span>
          {erroCopia && <p className="field__error">Não foi possível copiar. Selecione a senha e copie manualmente.</p>}
          <Alert variant="warning" title="Esta senha aparece somente agora">
            Copie e entregue ao usuário por um canal seguro. Ela não poderá ser consultada depois. Se for perdida, use
            “Redefinir senha”. No primeiro acesso, o usuário deverá criar uma senha pessoal.
          </Alert>
        </>
      )}
    </Modal>
  );
}

interface ErrosForm {
  nome?: string;
  email?: string;
  perfil?: string;
}

function UsuarioFormModal({
  form,
  meuId,
  onClose,
  onCriado,
  onAtualizado,
}: {
  form: Formulario | null;
  meuId: number | undefined;
  onClose: () => void;
  onCriado: (r: UsuarioComSenha) => void;
  onAtualizado: (u: Usuario, mudouPerfil: boolean) => void;
}) {
  const editando = form?.modo === 'editar' ? form.usuario : null;
  const proprio = editando !== null && editando.id === meuId;

  const [nome, setNome] = useState('');
  const [email, setEmail] = useState('');
  const [perfil, setPerfil] = useState<'' | Perfil>('');
  const [erros, setErros] = useState<ErrosForm>({});
  const [erroGeral, setErroGeral] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    setNome(editando?.nome ?? '');
    setEmail(editando?.email ?? '');
    setPerfil(editando?.perfil ?? '');
    setErros({});
    setErroGeral(null);
  }, [form, editando]);

  const mudouPerfil = editando !== null && perfil !== '' && perfil !== editando.perfil;

  async function salvar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (salvando) return;
    const n = nome.trim().replace(/\s+/g, ' ');
    const e = email.trim().toLowerCase();
    const errs: ErrosForm = {};
    if (n.length < 2) errs.nome = 'Informe o nome (mínimo de 2 caracteres).';
    if (!e) errs.email = 'Informe o e-mail.';
    else if (!EMAIL_RE.test(e)) errs.email = 'Informe um e-mail válido.';
    if (!perfil) errs.perfil = 'Selecione o perfil.';
    setErros(errs);
    setErroGeral(null);
    if (errs.nome || errs.email || errs.perfil || !perfil) return;

    setSalvando(true);
    try {
      const payload = { nome: n, email: e, perfil };
      if (editando) onAtualizado(await usersApi.atualizar(editando.id, payload), mudouPerfil);
      else onCriado(await usersApi.criar(payload));
    } catch (err) {
      const campos = errosPorCampo(err) as ErrosForm;
      if (campos.nome || campos.email || campos.perfil) setErros(campos);
      else setErroGeral(mensagemDeErro(err, 'Não foi possível salvar o usuário.'));
    } finally {
      setSalvando(false);
    }
  }

  const formId = 'usuario-form';

  return (
    <Modal
      open={form !== null}
      title={editando ? 'Editar usuário' : 'Cadastrar usuário'}
      description={
        editando
          ? undefined
          : 'Uma senha temporária será gerada e exibida uma única vez. No primeiro acesso, o usuário define a própria senha.'
      }
      busy={salvando}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={salvando}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} loading={salvando}>
            {editando ? 'Salvar alterações' : 'Cadastrar usuário'}
          </Button>
        </>
      }
    >
      <form id={formId} className="usr-form" onSubmit={salvar} noValidate>
        <Input
          label="Nome"
          required
          maxLength={120}
          autoComplete="off"
          value={nome}
          onChange={(ev) => {
            setNome(ev.target.value);
            setErros((er) => ({ ...er, nome: undefined }));
          }}
          error={erros.nome}
          autoFocus
        />
        <Input
          label="E-mail"
          type="email"
          required
          maxLength={160}
          autoComplete="off"
          inputMode="email"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="nome@empresa.com.br"
          value={email}
          onChange={(ev) => {
            setEmail(ev.target.value);
            setErros((er) => ({ ...er, email: undefined }));
          }}
          error={erros.email}
        />
        <Select
          label="Perfil de acesso"
          required
          placeholder="Selecione"
          options={OPCOES_PERFIL}
          value={perfil}
          disabled={proprio}
          hint={
            proprio
              ? 'Você não pode alterar o seu próprio perfil.'
              : mudouPerfil
                ? 'A troca de perfil encerra as sessões abertas deste usuário.'
                : perfil === 'ADMIN'
                  ? 'Administradores precisam configurar a verificação em duas etapas (MFA) no próximo acesso.'
                  : undefined
          }
          onChange={(ev) => {
            setPerfil(ev.target.value as '' | Perfil);
            setErros((er) => ({ ...er, perfil: undefined }));
          }}
          error={erros.perfil}
        />
        {erroGeral && <Alert variant="danger">{erroGeral}</Alert>}
      </form>
    </Modal>
  );
}

function AnonimizarModal({
  usuario,
  onClose,
  onAnonimizado,
}: {
  usuario: Usuario | null;
  onClose: () => void;
  onAnonimizado: (nomeAnterior: string) => void;
}) {
  const [palavra, setPalavra] = useState('');
  const [executando, setExecutando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    setPalavra('');
    setErro(null);
  }, [usuario]);

  const confirmado = palavra.trim() === PALAVRA_ANONIMIZAR;
  const formId = 'anonimizar-form';

  async function anonimizar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!usuario || !confirmado || executando) return;
    setExecutando(true);
    setErro(null);
    try {
      await usersApi.anonimizar(usuario.id, palavra.trim());
      onAnonimizado(usuario.nome);
    } catch (err) {
      setErro(mensagemDeErro(err, 'Não foi possível anonimizar o usuário.'));
    } finally {
      setExecutando(false);
    }
  }

  return (
    <Modal
      open={usuario !== null}
      title="Anonimizar dados pessoais?"
      busy={executando}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={executando}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} variant="danger" loading={executando} disabled={!confirmado}>
            <UserX size={18} aria-hidden="true" />
            Anonimizar definitivamente
          </Button>
        </>
      }
    >
      {usuario && (
        <form id={formId} className="usr-form" onSubmit={anonimizar} noValidate>
          <p>
            O nome e o e-mail de <strong className="dialog__destaque">{usuario.nome}</strong> ({usuario.email}) serão
            substituídos por valores anônimos, o MFA será apagado e o acesso fica impossível.
          </p>
          <p className="text-muted">
            Transações, contas, relatórios e o histórico de auditoria são mantidos, agora com a referência anônima. Nos
            registros de auditoria dele, o e-mail, o IP e o navegador também são removidos.
          </p>
          <Alert variant="danger" title="Esta ação não pode ser desfeita">
            O usuário não poderá ser reativado, editado nem receber nova senha.
          </Alert>
          <Input
            label={`Para confirmar, digite ${PALAVRA_ANONIMIZAR}`}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={20}
            value={palavra}
            onChange={(e) => {
              setPalavra(e.target.value);
              setErro(null);
            }}
            autoFocus
          />
          {erro && <Alert variant="danger">{erro}</Alert>}
        </form>
      )}
    </Modal>
  );
}

function textosConfirmacao(p: Pendente): { titulo: string; botao: string; perigo: boolean; corpo: string } {
  const nome = p.usuario.nome;
  switch (p.tipo) {
    case 'perfil':
      return {
        titulo: 'Alterar perfil?',
        botao: 'Alterar perfil',
        perigo: false,
        corpo: `${nome} passará de ${PERFIL_LABEL[p.usuario.perfil]} para ${PERFIL_LABEL[p.perfil]}. As sessões abertas desse usuário serão encerradas e ele entrará de novo com as novas permissões.${p.perfil === 'ADMIN' ? ' Como Administrador, precisará configurar a verificação em duas etapas.' : ''}`,
      };
    case 'desativar':
      return {
        titulo: 'Desativar usuário?',
        botao: 'Desativar',
        perigo: true,
        corpo: `${nome} perderá o acesso imediatamente (as sessões abertas são encerradas). O histórico é mantido e a conta pode ser reativada depois.`,
      };
    case 'reativar':
      return {
        titulo: 'Reativar usuário?',
        botao: 'Reativar',
        perigo: false,
        corpo: `${nome} voltará a acessar o sistema com o perfil ${PERFIL_LABEL[p.usuario.perfil]}.`,
      };
    case 'redefinir':
      return {
        titulo: 'Redefinir senha?',
        botao: 'Gerar senha temporária',
        perigo: true,
        corpo: `Uma nova senha temporária será gerada para ${nome}. A senha atual deixa de valer, as sessões abertas são encerradas e a troca será obrigatória no próximo acesso.`,
      };
    case 'desbloquear':
      return {
        titulo: 'Desbloquear acesso?',
        botao: 'Desbloquear',
        perigo: false,
        corpo: `O bloqueio temporário e as tentativas inválidas de ${nome} serão zerados.`,
      };
    case 'resetarMfa':
      return {
        titulo: 'Redefinir verificação em duas etapas?',
        botao: 'Redefinir MFA',
        perigo: true,
        corpo: `O aplicativo autenticador e os códigos de recuperação de ${nome} deixam de valer e as sessões abertas são encerradas. No próximo login, será preciso cadastrar o MFA novamente (QR code).`,
      };
    default:
      return { titulo: '', botao: '', perigo: false, corpo: '' };
  }
}

const AVISO_SUCESSO: Record<AcaoConfirmavel | 'perfil', (nome: string) => string> = {
  perfil: (n) => `Perfil de ${n} alterado. As sessões dele foram encerradas.`,
  desativar: (n) => `${n} foi desativado.`,
  reativar: (n) => `${n} foi reativado.`,
  redefinir: (n) => `Senha de ${n} redefinida.`,
  desbloquear: (n) => `Acesso de ${n} desbloqueado.`,
  resetarMfa: (n) => `Verificação em duas etapas de ${n} redefinida.`,
};

export function UsuariosPage() {
  const { user: eu } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const filtros = useMemo(() => lerFiltros(searchParams), [searchParams]);

  const [busca, setBusca] = useState(filtros.busca ?? '');
  const [perfilFiltro, setPerfilFiltro] = useState<'' | Perfil>(filtros.perfil ?? '');
  const [statusFiltro, setStatusFiltro] = useState<'' | StatusUsuario>(filtros.status ?? '');

  const [dados, setDados] = useState<ListaUsuarios | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [recarga, setRecarga] = useState(0);
  const [aviso, setAviso] = useState<string | null>(null);

  const [form, setForm] = useState<Formulario | null>(null);
  const [pendente, setPendente] = useState<Pendente | null>(null);
  const [executando, setExecutando] = useState(false);
  const [erroAcao, setErroAcao] = useState<string | null>(null);
  const [senha, setSenha] = useState<{ dados: UsuarioComSenha; titulo: string } | null>(null);
  const [anonimizando, setAnonimizando] = useState<Usuario | null>(null);

  useEffect(() => {
    setBusca(filtros.busca ?? '');
    setPerfilFiltro(filtros.perfil ?? '');
    setStatusFiltro(filtros.status ?? '');
  }, [filtros]);

  useEffect(() => {
    const controller = new AbortController();
    setCarregando(true);
    setErro(null);
    usersApi
      .listar(
        { busca: filtros.busca, perfil: filtros.perfil, status: filtros.status, pagina: filtros.pagina, porPagina: POR_PAGINA },
        controller.signal,
      )
      .then(setDados)
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setErro(mensagemDeErro(err, 'Não foi possível carregar os usuários.'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setCarregando(false);
      });
    return () => controller.abort();
  }, [filtros, recarga]);

  const recarregar = () => setRecarga((n) => n + 1);

  function aplicarFiltros(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const p = new URLSearchParams();
    if (busca.trim()) p.set('busca', busca.trim());
    if (perfilFiltro) p.set('perfil', perfilFiltro);
    if (statusFiltro) p.set('status', statusFiltro);
    setSearchParams(p);
    recarregar();
  }

  function irParaPagina(pagina: number) {
    const p = new URLSearchParams(searchParams);
    if (pagina > 1) p.set('pagina', String(pagina));
    else p.delete('pagina');
    setSearchParams(p);
  }

  function abrir(p: Pendente) {
    setErroAcao(null);
    setAviso(null);
    setPendente(p);
  }

  async function confirmar() {
    const p = pendente;
    if (!p) return;
    const u = p.usuario;
    setExecutando(true);
    setErroAcao(null);
    try {
      switch (p.tipo) {
        case 'perfil':
          await usersApi.atualizar(u.id, { nome: u.nome, email: u.email, perfil: p.perfil });
          break;
        case 'desativar':
          await usersApi.desativar(u.id);
          break;
        case 'reativar':
          await usersApi.reativar(u.id);
          break;
        case 'redefinir': {
          const r = await usersApi.redefinirSenha(u.id);
          setSenha({ dados: r, titulo: 'Nova senha temporária' });
          break;
        }
        case 'desbloquear':
          await usersApi.desbloquear(u.id);
          break;
        case 'resetarMfa':
          await usersApi.resetarMfa(u.id);
          break;
      }
      setPendente(null);
      setAviso(AVISO_SUCESSO[p.tipo](u.nome));
      recarregar();
    } catch (err) {
      setErroAcao(mensagemDeErro(err, 'Não foi possível concluir a ação. Tente novamente.'));
    } finally {
      setExecutando(false);
    }
  }

  function itensMenu(u: Usuario, souEu: boolean): ItemMenu[] {
    const itens: ItemMenu[] = [];
    if (!souEu) itens.push({ chave: 'senha', label: 'Redefinir senha', icone: KeyRound, onSelect: () => abrir({ tipo: 'redefinir', usuario: u }) });
    if (u.bloqueado || u.tentativasFalhas > 0) {
      itens.push({ chave: 'desbloquear', label: 'Desbloquear acesso', icone: LockOpen, onSelect: () => abrir({ tipo: 'desbloquear', usuario: u }) });
    }
    if (!souEu && u.mfaAtivo) {
      itens.push({ chave: 'mfa', label: 'Redefinir MFA', icone: ShieldOff, perigo: true, onSelect: () => abrir({ tipo: 'resetarMfa', usuario: u }) });
    }
    if (!souEu && !u.ativo) {
      itens.push({
        chave: 'anonimizar',
        label: 'Anonimizar dados (LGPD)',
        icone: UserX,
        perigo: true,
        onSelect: () => {
          setAviso(null);
          setAnonimizando(u);
        },
      });
    }
    return itens;
  }

  const itens = dados?.itens ?? [];
  const confirmacao = pendente ? textosConfirmacao(pendente) : null;
  const filtrando = Boolean(filtros.busca || filtros.perfil || filtros.status);

  return (
    <>
      <PageHeader
        title="Usuários e perfis de acesso"
        subtitle="Exclusivo do Administrador · princípio do menor privilégio"
        actions={
          <Button
            onClick={() => {
              setAviso(null);
              setForm({ modo: 'novo' });
            }}
          >
            <Plus size={20} aria-hidden="true" />
            Cadastrar usuário
          </Button>
        }
      />

      <div className="page-stack">
        <section className="usr-perfis" aria-label="Perfis de acesso">
          {PERFIS.map((p) => (
            <Card key={p} as="article" className="usr-perfil">
              <h2 className="usr-perfil__titulo">{PERFIL_LABEL[p]}</h2>
              <p className="usr-perfil__texto">{DESCRICAO_PERFIL[p]}</p>
            </Card>
          ))}
        </section>

        <Card className="tx-filtros">
          <form className="usr-filtros" onSubmit={aplicarFiltros} role="search" aria-label="Filtrar usuários" noValidate>
            <Input
              label="Buscar"
              type="search"
              placeholder="Nome ou e-mail"
              maxLength={100}
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
            />
            <Select
              label="Perfil"
              placeholder="Todos"
              options={OPCOES_PERFIL}
              value={perfilFiltro}
              onChange={(e) => setPerfilFiltro(e.target.value as '' | Perfil)}
            />
            <Select
              label="Situação"
              placeholder="Todas"
              options={[
                { value: 'ativo', label: 'Ativos' },
                { value: 'inativo', label: 'Desativados' },
              ]}
              value={statusFiltro}
              onChange={(e) => setStatusFiltro(e.target.value as '' | StatusUsuario)}
            />
            <Button type="submit" variant="outline" className="tx-filtros__submit">
              Filtrar
            </Button>
          </form>
        </Card>

        {aviso && (
          <div className="tx-aviso">
            <Alert variant="success">{aviso}</Alert>
            <button type="button" className="link-button" onClick={() => setAviso(null)}>
              Fechar aviso
            </button>
          </div>
        )}

        {erro ? (
          <Card>
            <div className="tx-estado">
              <Alert variant="danger">{erro}</Alert>
              <Button variant="secondary" onClick={recarregar}>
                <RefreshCw size={18} aria-hidden="true" />
                Tentar novamente
              </Button>
            </div>
          </Card>
        ) : (
          <Card flush>
            <div className="tx-tabela-wrap">
              <table
                className={['tx-tabela', 'usr-tabela', carregando && dados && 'tx-tabela--recarregando'].filter(Boolean).join(' ')}
                aria-busy={carregando}
              >
                <caption className="sr-only">Usuários cadastrados</caption>
                <thead>
                  <tr>
                    <th scope="col">Nome</th>
                    <th scope="col">E-mail</th>
                    <th scope="col">Perfil</th>
                    <th scope="col">Último acesso</th>
                    <th scope="col">Situação</th>
                    <th scope="col" className="tx-col-acoes">
                      Ações
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {!dados && carregando && (
                    <tr className="tx-linha-estado">
                      <td colSpan={6}>
                        <div className="tx-estado" role="status">
                          <span className="full-status__spinner" aria-hidden="true" />
                          Carregando usuários…
                        </div>
                      </td>
                    </tr>
                  )}

                  {dados && dados.total === 0 && (
                    <tr className="tx-linha-estado">
                      <td colSpan={6}>
                        <div className="tx-estado">
                          <Users size={40} aria-hidden="true" className="tx-estado__icone" />
                          <p className="tx-estado__titulo">Nenhum usuário encontrado</p>
                          {filtrando && (
                            <Button variant="secondary" onClick={() => setSearchParams(new URLSearchParams())}>
                              Limpar filtros
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}

                  {dados && dados.total > 0 && itens.length === 0 && (
                    <tr className="tx-linha-estado">
                      <td colSpan={6}>
                        <div className="tx-estado">
                          <p className="text-muted">Esta página não existe mais.</p>
                          <Button variant="secondary" onClick={() => irParaPagina(1)}>
                            Ir para a primeira página
                          </Button>
                        </div>
                      </td>
                    </tr>
                  )}

                  {itens.map((u) => {
                    const souEu = u.id === eu?.id;
                    return (
                      <tr key={u.id} className={u.ativo ? undefined : 'usr-linha--inativa'}>
                        <td className="usr-nome">
                          <span className="usr-nome__texto">
                            {u.nome}
                            {souEu && <span className="text-muted usr-voce"> (você)</span>}
                          </span>
                          <span className="usr-flags">
                            {u.perfil === 'ADMIN' &&
                              (u.mfaAtivo ? (
                                <Badge variant="success" title="Verificação em duas etapas ativa">
                                  <ShieldCheck size={14} aria-hidden="true" />
                                  MFA ativo
                                </Badge>
                              ) : (
                                <Badge variant="warning" title="O MFA será configurado no próximo acesso">
                                  <ShieldAlert size={14} aria-hidden="true" />
                                  MFA pendente
                                </Badge>
                              ))}
                            {u.perfil !== 'ADMIN' && u.mfaAtivo && (
                              <Badge variant="success">
                                <ShieldCheck size={14} aria-hidden="true" />
                                MFA ativo
                              </Badge>
                            )}
                            {u.bloqueado && u.bloqueadoAte && (
                              <Badge variant="danger" title={`Bloqueado até ${formatarDataHora(u.bloqueadoAte)}`}>
                                <Lock size={14} aria-hidden="true" />
                                Bloqueado até {formatarDataHora(u.bloqueadoAte).slice(11)}
                              </Badge>
                            )}
                            {u.trocarSenha && (
                              <Badge variant="neutral" title="Ainda não trocou a senha temporária">
                                <KeyRound size={14} aria-hidden="true" />
                                Senha temporária
                              </Badge>
                            )}
                            {u.anonimizado && (
                              <Badge
                                variant="neutral"
                                title={u.anonimizadoEm ? `Anonimizado em ${formatarDataHora(u.anonimizadoEm)}` : 'Anonimizado'}
                              >
                                <UserX size={14} aria-hidden="true" />
                                Anonimizado (LGPD)
                              </Badge>
                            )}
                          </span>
                        </td>
                        <td className="usr-email">{u.email}</td>
                        <td className="usr-perfil-cel">
                          <label className="sr-only" htmlFor={`perfil-${u.id}`}>
                            Perfil de {u.nome}
                          </label>
                          <select
                            id={`perfil-${u.id}`}
                            className="field__control usr-perfil-select"
                            value={u.perfil}
                            disabled={souEu || u.anonimizado}
                            title={
                              souEu
                                ? 'Você não pode alterar o seu próprio perfil'
                                : u.anonimizado
                                  ? 'Usuário anonimizado não pode ser alterado'
                                  : undefined
                            }
                            onChange={(e) => {
                              const novo = e.target.value;
                              if (isPerfil(novo) && novo !== u.perfil) abrir({ tipo: 'perfil', usuario: u, perfil: novo });
                            }}
                          >
                            {OPCOES_PERFIL.map((o) => (
                              <option key={o.value} value={o.value}>
                                {o.label}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="usr-acesso">
                          <span title={u.ultimoAcesso ? formatarDataHora(u.ultimoAcesso) : undefined}>
                            {formatarUltimoAcesso(u.ultimoAcesso)}
                          </span>
                        </td>
                        <td className="usr-situacao">
                          <Badge variant={u.ativo ? 'success' : 'neutral'}>{u.ativo ? 'Ativo' : 'Desativado'}</Badge>
                        </td>
                        <td className="tx-col-acoes">
                          {u.anonimizado ? (
                            <span className="text-muted">Sem ações</span>
                          ) : (
                          <div className="tx-acoes usr-acoes">
                            <button
                              type="button"
                              className="tx-acao"
                              aria-label={`Editar ${u.nome}`}
                              onClick={() => {
                                setAviso(null);
                                setForm({ modo: 'editar', usuario: u });
                              }}
                            >
                              <Pencil size={16} aria-hidden="true" />
                              Editar
                            </button>
                            {!souEu &&
                              (u.ativo ? (
                                <button
                                  type="button"
                                  className="tx-acao tx-acao--perigo"
                                  aria-label={`Desativar ${u.nome}`}
                                  onClick={() => abrir({ tipo: 'desativar', usuario: u })}
                                >
                                  <Ban size={16} aria-hidden="true" />
                                  Desativar
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="tx-acao tx-acao--perigo"
                                  aria-label={`Reativar ${u.nome}`}
                                  onClick={() => abrir({ tipo: 'reativar', usuario: u })}
                                >
                                  <RotateCcw size={16} aria-hidden="true" />
                                  Reativar
                                </button>
                              ))}
                            <MenuAcoes rotulo={`Mais ações para ${u.nome}`} itens={itensMenu(u, souEu)} />
                          </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {dados && dados.total > 0 && (
              <footer className="tx-rodape">
                <p className="text-muted" aria-live="polite">
                  {dados.total} {dados.total === 1 ? 'usuário' : 'usuários'}
                  {dados.totalPaginas > 1 && ` · Página ${dados.pagina} de ${dados.totalPaginas}`}
                </p>
                {dados.totalPaginas > 1 && (
                  <nav className="tx-paginacao" aria-label="Paginação">
                    <Button variant="secondary" disabled={filtros.pagina <= 1 || carregando} onClick={() => irParaPagina(filtros.pagina - 1)}>
                      <ChevronLeft size={18} aria-hidden="true" />
                      Anterior
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={filtros.pagina >= dados.totalPaginas || carregando}
                      onClick={() => irParaPagina(filtros.pagina + 1)}
                    >
                      Próxima
                      <ChevronRight size={18} aria-hidden="true" />
                    </Button>
                  </nav>
                )}
              </footer>
            )}
          </Card>
        )}

        <p className="adm-nota">
          Contas de Administrador exigem autenticação multifator (MFA). As permissões são revisadas a cada trimestre.
        </p>
      </div>

      <ConfirmDialog
        open={pendente !== null}
        title={confirmacao?.titulo ?? ''}
        confirmLabel={confirmacao?.botao ?? 'Confirmar'}
        confirmVariant={confirmacao?.perigo ? 'danger' : 'primary'}
        loading={executando}
        error={erroAcao}
        onConfirm={() => void confirmar()}
        onCancel={() => setPendente(null)}
      >
        {confirmacao && <p>{confirmacao.corpo}</p>}
      </ConfirmDialog>

      <UsuarioFormModal
        form={form}
        meuId={eu?.id}
        onClose={() => setForm(null)}
        onCriado={(r) => {
          setForm(null);
          setSenha({ dados: r, titulo: 'Usuário cadastrado' });
          setAviso(`${r.usuario.nome} foi cadastrado como ${PERFIL_LABEL[r.usuario.perfil]}.`);
          recarregar();
        }}
        onAtualizado={(u, mudouPerfil) => {
          setForm(null);
          setAviso(mudouPerfil ? AVISO_SUCESSO.perfil(u.nome) : `Dados de ${u.nome} atualizados.`);
          recarregar();
        }}
      />

      <SenhaTemporariaModal dados={senha?.dados ?? null} titulo={senha?.titulo ?? ''} onClose={() => setSenha(null)} />

      <AnonimizarModal
        usuario={anonimizando}
        onClose={() => setAnonimizando(null)}
        onAnonimizado={(nomeAnterior) => {
          setAnonimizando(null);
          setAviso(`Os dados pessoais de ${nomeAnterior} foram anonimizados.`);
          recarregar();
        }}
      />
    </>
  );
}
