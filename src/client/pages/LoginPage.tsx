import { useRef, useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { AuthShell } from '../components/auth/AuthShell';
import { Alert, Button, Input } from '../components/ui';
import { useAuth } from '../auth/AuthContext';
import { ApiError } from '../lib/api';
import { authApi } from '../lib/auth';

export interface LoginLocationState {
  from?: string;
  aviso?: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Só caminhos internos simples, para evitar redirecionamento aberto via state.
const DESTINO_PERMITIDO = /^\/[A-Za-z0-9/_\-?=&%.]*$/;

export function destinoSeguro(from: string | undefined): string {
  if (typeof from !== 'string' || from.startsWith('//') || !DESTINO_PERMITIDO.test(from) || from.startsWith('/login')) {
    return '/';
  }
  return from;
}

function mensagemDeErro(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'INVALID_CREDENTIALS') {
      return 'E-mail ou senha incorretos. Após 5 tentativas, o acesso será bloqueado temporariamente.';
    }
    return err.message;
  }
  return 'Ocorreu um erro inesperado. Tente novamente.';
}

export function LoginPage() {
  const { status, setAuthenticatedUser } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const state = (location.state ?? null) as LoginLocationState | null;
  const from = destinoSeguro(state?.from);

  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [manterConectado, setManterConectado] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; senha?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [showForgot, setShowForgot] = useState(false);

  const emailRef = useRef<HTMLInputElement>(null);
  const senhaRef = useRef<HTMLInputElement>(null);

  if (status === 'authenticated') return <Navigate to={from} replace />;

  function validar(): { email?: string; senha?: string } {
    const errs: { email?: string; senha?: string } = {};
    const e = email.trim();
    if (!e) errs.email = 'Informe o e-mail.';
    else if (!EMAIL_RE.test(e)) errs.email = 'Informe um e-mail válido.';
    if (!senha) errs.senha = 'Informe a senha.';
    return errs;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    const errs = validar();
    setFieldErrors(errs);
    if (errs.email || errs.senha) {
      (errs.email ? emailRef : senhaRef).current?.focus();
      return;
    }

    setSubmitting(true);
    setFormError(null);
    try {
      const res = await authApi.login(email.trim().toLowerCase(), senha, manterConectado);
      if (res.mfaRequired) {
        navigate('/login/mfa', { state: { from } satisfies LoginLocationState });
        return;
      }
      setAuthenticatedUser(res.user);
      navigate(from, { replace: true });
    } catch (err) {
      setSenha('');
      setFormError(mensagemDeErro(err));
      senhaRef.current?.focus();
    } finally {
      setSubmitting(false);
    }
  }

  const senhaErrorId = fieldErrors.senha ? 'login-senha-error' : undefined;

  return (
    <AuthShell>
      <h1 className="auth-card__title">Acesse sua conta</h1>
      <p className="auth-card__subtitle">Entre com o e-mail e a senha fornecidos pelo administrador da sua empresa.</p>

      {state?.aviso && !formError && (
        <Alert variant="info" className="auth-card__notice">
          {state.aviso}
        </Alert>
      )}

      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        <Input
          ref={emailRef}
          label="E-mail"
          type="email"
          name="email"
          autoComplete="username"
          inputMode="email"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="nome@empresa.com.br"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={fieldErrors.email}
          maxLength={160}
        />

        <div className="field">
          <div className="auth-form__label-row">
            <label htmlFor="login-senha" className="field__label">
              Senha
            </label>
            <button
              type="button"
              className="link-button"
              aria-expanded={showForgot}
              onClick={() => setShowForgot((v) => !v)}
            >
              Esqueci minha senha
            </button>
          </div>
          <input
            ref={senhaRef}
            id="login-senha"
            type="password"
            name="senha"
            autoComplete="current-password"
            className="field__control"
            placeholder="Digite sua senha"
            value={senha}
            onChange={(e) => setSenha(e.target.value)}
            aria-invalid={fieldErrors.senha ? true : undefined}
            aria-describedby={senhaErrorId}
            maxLength={200}
          />
          {fieldErrors.senha && (
            <p id="login-senha-error" className="field__error" role="alert">
              {fieldErrors.senha}
            </p>
          )}
        </div>

        {showForgot && (
          <Alert variant="info">
            Fale com o administrador do sistema para redefinir sua senha.
          </Alert>
        )}

        {formError && (
          <Alert variant="warning" className="auth-alert">
            {formError}
          </Alert>
        )}

        <label className="checkbox">
          <input
            type="checkbox"
            className="checkbox__input"
            checked={manterConectado}
            onChange={(e) => setManterConectado(e.target.checked)}
          />
          <span>Manter conectado neste dispositivo</span>
        </label>

        <Button type="submit" block loading={submitting}>
          {submitting ? 'Entrando…' : 'Entrar'}
        </Button>
      </form>
    </AuthShell>
  );
}
