import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { AuthShell } from '../components/auth/AuthShell';
import { Alert, Button, Input } from '../components/ui';
import { useAuth } from '../auth/AuthContext';
import { ApiError } from '../lib/api';
import { authApi, type MfaSetupResponse } from '../lib/auth';
import type { AuthUser } from '../types/domain';
import { destinoSeguro, type LoginLocationState } from './LoginPage';

type Fase = 'carregando' | 'erro' | 'configurar' | 'verificar' | 'codigos';

const ENCERRA_FLUXO = new Set(['MFA_SESSION_EXPIRED', 'ACCOUNT_LOCKED', 'USER_INACTIVE']);

function formatarChave(secret: string): string {
  return secret.replace(/(.{4})/g, '$1 ').trim();
}

export function MfaPage() {
  const { status, setAuthenticatedUser } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = destinoSeguro(((location.state ?? null) as LoginLocationState | null)?.from);

  const [fase, setFase] = useState<Fase>('carregando');
  const [email, setEmail] = useState('');
  const [setup, setSetup] = useState<MfaSetupResponse | null>(null);
  const [code, setCode] = useState('');
  const [usarRecuperacao, setUsarRecuperacao] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState('');
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [usuarioAtivado, setUsuarioAtivado] = useState<AuthUser | null>(null);
  const [guardouCodigos, setGuardouCodigos] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const [tentativa, setTentativa] = useState(0);

  const codeRef = useRef<HTMLInputElement>(null);

  const voltarAoLogin = useCallback(
    (aviso?: string) => navigate('/login', { replace: true, state: { from, aviso } satisfies LoginLocationState }),
    [navigate, from],
  );

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      setFase('carregando');
      try {
        const st = await authApi.mfaStatus(controller.signal);
        setEmail(st.email);
        if (st.mfaSetupRequired) {
          setSetup(await authApi.mfaSetup(controller.signal));
          setFase('configurar');
        } else {
          setFase('verificar');
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof ApiError && ENCERRA_FLUXO.has(err.code)) {
          voltarAoLogin(err.message);
          return;
        }
        setFormError(err instanceof ApiError ? err.message : 'Não foi possível carregar a verificação.');
        setFase('erro');
      }
    })();
    return () => controller.abort();
  }, [voltarAoLogin, tentativa]);

  useEffect(() => {
    if (fase === 'configurar' || fase === 'verificar') codeRef.current?.focus();
  }, [fase, usarRecuperacao]);

  if (status === 'authenticated' && fase !== 'codigos') return <Navigate to={from} replace />;

  function tratarErro(err: unknown) {
    if (err instanceof ApiError && ENCERRA_FLUXO.has(err.code)) {
      voltarAoLogin(err.message);
      return;
    }
    setFormError(err instanceof ApiError ? err.message : 'Ocorreu um erro inesperado. Tente novamente.');
    setCode('');
    setRecoveryCode('');
    codeRef.current?.focus();
  }

  async function handleAtivar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    if (code.length !== 6) {
      setFieldError('Informe os 6 dígitos exibidos no aplicativo.');
      codeRef.current?.focus();
      return;
    }
    setFieldError(undefined);
    setFormError(null);
    setSubmitting(true);
    try {
      const res = await authApi.mfaActivate(code);
      setRecoveryCodes(res.recoveryCodes);
      setUsuarioAtivado(res.user);
      setFase('codigos');
    } catch (err) {
      tratarErro(err);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleVerificar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const valor = usarRecuperacao ? recoveryCode.trim() : code;
    const valido = usarRecuperacao ? valor.replace(/[^A-Za-z0-9]/g, '').length >= 10 : valor.length === 6;
    if (!valido) {
      setFieldError(usarRecuperacao ? 'Informe um código de recuperação no formato XXXXX-XXXXX.' : 'Informe os 6 dígitos exibidos no aplicativo.');
      codeRef.current?.focus();
      return;
    }
    setFieldError(undefined);
    setFormError(null);
    setSubmitting(true);
    try {
      const res = usarRecuperacao ? await authApi.mfaVerifyRecovery(valor) : await authApi.mfaVerifyCode(valor);
      setAuthenticatedUser(res.user);
      navigate(from, { replace: true });
    } catch (err) {
      tratarErro(err);
    } finally {
      setSubmitting(false);
    }
  }

  async function copiarCodigos() {
    try {
      await navigator.clipboard.writeText(recoveryCodes.join('\n'));
      setCopiado(true);
    } catch {
      setCopiado(false);
    }
  }

  function baixarCodigos() {
    const conteudo = `Altus Finance: códigos de recuperação (${email})\nCada código pode ser usado uma única vez.\n\n${recoveryCodes.join('\n')}\n`;
    const url = URL.createObjectURL(new Blob([conteudo], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'altus-finance-codigos-recuperacao.txt';
    a.click();
    URL.revokeObjectURL(url);
  }

  function concluir() {
    if (!usuarioAtivado) return;
    setAuthenticatedUser(usuarioAtivado);
    navigate(from, { replace: true });
  }

  async function cancelar() {
    try {
      await authApi.logout();
    } catch {
      // o cookie de pré-autenticação expira sozinho
    }
    voltarAoLogin();
  }

  const campoCodigo = (
    <Input
      ref={codeRef}
      label="Código de 6 dígitos"
      inputMode="numeric"
      autoComplete="one-time-code"
      pattern="[0-9]*"
      maxLength={6}
      placeholder="000000"
      className="mfa-code-input"
      value={code}
      onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
      error={fieldError}
    />
  );

  const botaoCancelar = (
    <button type="button" className="link-button auth-card__back" onClick={() => void cancelar()}>
      Voltar para o login
    </button>
  );

  if (fase === 'carregando') {
    return (
      <AuthShell>
        <h1 className="auth-card__title">Verificação em duas etapas</h1>
        <p className="auth-card__subtitle" role="status">
          Carregando…
        </p>
      </AuthShell>
    );
  }

  if (fase === 'erro') {
    return (
      <AuthShell>
        <h1 className="auth-card__title">Verificação em duas etapas</h1>
        <div className="auth-form">
          <Alert variant="warning" className="auth-alert">
            {formError}
          </Alert>
          <Button
            block
            onClick={() => {
              setFormError(null);
              setTentativa((n) => n + 1);
            }}
          >
            Tentar novamente
          </Button>
          {botaoCancelar}
        </div>
      </AuthShell>
    );
  }

  if (fase === 'codigos') {
    return (
      <AuthShell>
        <h1 className="auth-card__title">Guarde seus códigos de recuperação</h1>
        <p className="auth-card__subtitle">
          A verificação em duas etapas está ativa. Se você perder o acesso ao aplicativo autenticador, use um destes
          códigos para entrar.
        </p>
        <div className="auth-form">
          <Alert variant="warning" className="auth-alert">
            Guarde estes códigos em local seguro (ex.: gerenciador de senhas). Cada um pode ser usado uma única vez e
            eles <strong>não serão exibidos novamente</strong>.
          </Alert>

          <ul className="recovery-codes" aria-label="Códigos de recuperação">
            {recoveryCodes.map((c) => (
              <li key={c}>
                <code>{c}</code>
              </li>
            ))}
          </ul>

          <div className="auth-form__actions">
            <Button variant="secondary" size="sm" onClick={() => void copiarCodigos()}>
              {copiado ? 'Códigos copiados' : 'Copiar códigos'}
            </Button>
            <Button variant="secondary" size="sm" onClick={baixarCodigos}>
              Baixar .txt
            </Button>
          </div>
          <span className="sr-only" role="status">
            {copiado ? 'Códigos copiados para a área de transferência.' : ''}
          </span>

          <label className="checkbox">
            <input
              type="checkbox"
              className="checkbox__input"
              checked={guardouCodigos}
              onChange={(e) => setGuardouCodigos(e.target.checked)}
            />
            <span>Guardei meus códigos em local seguro</span>
          </label>

          <Button block disabled={!guardouCodigos} onClick={concluir}>
            Continuar
          </Button>
        </div>
      </AuthShell>
    );
  }

  if (fase === 'configurar' && setup) {
    return (
      <AuthShell>
        <h1 className="auth-card__title">Configure a verificação em duas etapas</h1>
        <p className="auth-card__subtitle">
          Contas de Administrador exigem autenticação multifator. Use um aplicativo autenticador (Google
          Authenticator, Microsoft Authenticator, Authy…).
        </p>

        <ol className="mfa-steps">
          <li>Abra o aplicativo e escaneie o QR code abaixo.</li>
          <li>Digite o código de 6 dígitos que aparecer no aplicativo.</li>
        </ol>

        <div className="mfa-qr">
          <img
            src={setup.qrCodeDataUrl}
            width={200}
            height={200}
            alt={`QR code para cadastrar a conta ${email} no aplicativo autenticador`}
          />
        </div>

        <details className="mfa-manual">
          <summary>Não consegue escanear? Digite a chave manualmente</summary>
          <code className="mfa-manual__key">{formatarChave(setup.secret)}</code>
        </details>

        <form className="auth-form" onSubmit={handleAtivar} noValidate>
          {campoCodigo}
          {formError && (
            <Alert variant="warning" className="auth-alert">
              {formError}
            </Alert>
          )}
          <Button type="submit" block loading={submitting}>
            {submitting ? 'Verificando…' : 'Ativar e entrar'}
          </Button>
          {botaoCancelar}
        </form>
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <h1 className="auth-card__title">Verificação em duas etapas</h1>
      <p className="auth-card__subtitle">
        {usarRecuperacao
          ? 'Informe um dos códigos de recuperação que você guardou ao ativar a verificação.'
          : 'Abra o aplicativo autenticador e informe o código de 6 dígitos.'}
      </p>

      <form className="auth-form" onSubmit={handleVerificar} noValidate>
        {usarRecuperacao ? (
          <Input
            ref={codeRef}
            label="Código de recuperação"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={32}
            placeholder="XXXXX-XXXXX"
            className="mfa-code-input"
            value={recoveryCode}
            onChange={(e) => setRecoveryCode(e.target.value)}
            error={fieldError}
          />
        ) : (
          campoCodigo
        )}

        {formError && (
          <Alert variant="warning" className="auth-alert">
            {formError}
          </Alert>
        )}

        <Button type="submit" block loading={submitting}>
          {submitting ? 'Verificando…' : 'Verificar'}
        </Button>

        <button
          type="button"
          className="link-button"
          onClick={() => {
            setUsarRecuperacao((v) => !v);
            setFieldError(undefined);
            setFormError(null);
          }}
        >
          {usarRecuperacao ? 'Usar o código do aplicativo' : 'Usar código de recuperação'}
        </button>
        {botaoCancelar}
      </form>
    </AuthShell>
  );
}
