import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Logo } from '../layout/Logo';
import { Card } from '../ui';

interface AuthShellProps {
  children: ReactNode;
}

export function AuthShell({ children }: AuthShellProps) {
  return (
    <div className="auth-page">
      <header className="auth-page__brand">
        <Logo className="auth-page__logo" />
      </header>

      <main className="auth-page__main">
        <Card as="div" className="auth-card">
          {children}
        </Card>

        <p className="auth-page__notice">
          <span className="auth-page__notice-line">
            Conexão protegida. Ao entrar, você concorda com a <Link to="/privacidade">Política de Privacidade</Link>.
          </span>
          <br />
          <span className="auth-page__notice-line">Problemas para acessar? Fale com o administrador do sistema.</span>
        </p>
      </main>

      <footer className="auth-page__footer">© 2026 Altus Finance · Projeto acadêmico</footer>
    </div>
  );
}
