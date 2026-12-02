import { useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AuthShell } from '../components/auth/AuthShell';
import { Alert, Button, Input } from '../components/ui';
import { useAuth } from '../auth/AuthContext';
import { ApiError, errosPorCampo } from '../lib/api';
import { MSG_POLITICA_SENHA, authApi, senhaAtendePolitica } from '../lib/auth';
import { destinoSeguro, type LoginLocationState } from './LoginPage';

interface Erros {
  senhaAtual?: string;
  novaSenha?: string;
  confirmacao?: string;
}

export function TrocarSenhaPage() {
  const { user, setAuthenticatedUser, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = destinoSeguro(((location.state ?? null) as LoginLocationState | null)?.from);
  const obrigatoria = user?.trocarSenha ?? false;

  const [senhaAtual, setSenhaAtual] = useState('');
  const [novaSenha, setNovaSenha] = useState('');
  const [confirmacao, setConfirmacao] = useState('');
  const [erros, setErros] = useState<Erros>({});
  const [erroGeral, setErroGeral] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const atualRef = useRef<HTMLInputElement>(null);
  const novaRef = useRef<HTMLInputElement>(null);
  const confirmacaoRef = useRef<HTMLInputElement>(null);

  function validar(): Erros {
    const e: Erros = {};
    if (!senhaAtual) e.senhaAtual = obrigatoria ? 'Informe a senha temporária.' : 'Informe a senha atual.';
    if (!novaSenha) e.novaSenha = 'Informe a nova senha.';
    else if (!senhaAtendePolitica(novaSenha)) e.novaSenha = MSG_POLITICA_SENHA;
    else if (novaSenha === senhaAtual) e.novaSenha = 'A nova senha deve ser diferente da atual.';
    if (!e.novaSenha && confirmacao !== novaSenha) e.confirmacao = 'As senhas não conferem.';
    return e;
  }

  function focarPrimeiroErro(e: Erros) {
    if (e.senhaAtual) atualRef.current?.focus();
    else if (e.novaSenha) novaRef.current?.focus();
    else if (e.confirmacao) confirmacaoRef.current?.focus();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (enviando) return;
    const e = validar();
    setErros(e);
    setErroGeral(null);
    if (e.senhaAtual || e.novaSenha || e.confirmacao) {
      focarPrimeiroErro(e);
      return;
    }

    setEnviando(true);
    try {
      const res = await authApi.trocarSenha(senhaAtual, novaSenha);
      setAuthenticatedUser(res.user);
      navigate(from, { replace: true, state: null });
    } catch (err) {
      const campos = errosPorCampo(err) as Erros;
      if (campos.senhaAtual || campos.novaSenha) {
        setErros(campos);
        focarPrimeiroErro(campos);
      } else {
        setErroGeral(err instanceof ApiError ? err.message : 'Não foi possível alterar a senha. Tente novamente.');
      }
    } finally {
      setEnviando(false);
    }
  }

  async function sair() {
    await logout();
    navigate('/login', { replace: true });
  }

  return (
    <AuthShell>
      <h1 className="auth-card__title">{obrigatoria ? 'Defina uma nova senha' : 'Alterar senha'}</h1>
      <p className="auth-card__subtitle">
        {obrigatoria
          ? 'Você entrou com uma senha temporária fornecida pelo administrador. Para continuar, crie uma senha pessoal.'
          : 'Ao alterar a senha, as sessões abertas em outros dispositivos são encerradas.'}
      </p>

      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        {/* Campo oculto ajuda gerenciadores de senha a associar a conta. */}
        <input type="email" name="username" autoComplete="username" value={user?.email ?? ''} readOnly hidden />
        <Input
          ref={atualRef}
          label={obrigatoria ? 'Senha temporária' : 'Senha atual'}
          type="password"
          autoComplete="current-password"
          maxLength={200}
          value={senhaAtual}
          onChange={(e) => {
            setSenhaAtual(e.target.value);
            setErros((er) => ({ ...er, senhaAtual: undefined }));
          }}
          error={erros.senhaAtual}
        />
        <Input
          ref={novaRef}
          label="Nova senha"
          type="password"
          autoComplete="new-password"
          maxLength={200}
          hint={erros.novaSenha ? undefined : MSG_POLITICA_SENHA}
          value={novaSenha}
          onChange={(e) => {
            setNovaSenha(e.target.value);
            setErros((er) => ({ ...er, novaSenha: undefined }));
          }}
          error={erros.novaSenha}
        />
        <Input
          ref={confirmacaoRef}
          label="Confirme a nova senha"
          type="password"
          autoComplete="new-password"
          maxLength={200}
          value={confirmacao}
          onChange={(e) => {
            setConfirmacao(e.target.value);
            setErros((er) => ({ ...er, confirmacao: undefined }));
          }}
          error={erros.confirmacao}
        />

        {erroGeral && (
          <Alert variant="warning" className="auth-alert">
            {erroGeral}
          </Alert>
        )}

        <Button type="submit" block loading={enviando}>
          {enviando ? 'Salvando…' : 'Salvar nova senha'}
        </Button>

        {obrigatoria ? (
          <button type="button" className="link-button auth-card__back" onClick={() => void sair()}>
            Sair
          </button>
        ) : (
          <button type="button" className="link-button auth-card__back" onClick={() => navigate(-1)}>
            Cancelar
          </button>
        )}
      </form>
    </AuthShell>
  );
}
