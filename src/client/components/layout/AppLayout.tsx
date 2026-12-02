import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { KeyRound, UserRound } from 'lucide-react';
import { Sidebar } from './Sidebar';
import { UserChip } from './UserChip';
import { AlertasSino } from './AlertasSino';
import { Logo } from './Logo';
import { navegacaoPara } from './navigation';
import { useAuth } from '../../auth/AuthContext';
import './layout.css';

const SIDEBAR_ID = 'app-sidebar';

export function AppLayout() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const { user, logout, hasPermission } = useAuth();

  const sections = useMemo(() => navegacaoPara(user?.permissoes ?? []), [user]);

  const closeMenu = useCallback(() => setMenuOpen(false), []);

  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  const handleLogout = useCallback(async () => {
    setLoggingOut(true);
    await logout();
    navigate('/login', { replace: true });
  }, [logout, navigate]);

  return (
    <div className="app-shell">
      <a href="#conteudo" className="skip-link">
        Pular para o conteúdo
      </a>

      <Sidebar
        id={SIDEBAR_ID}
        open={menuOpen}
        sections={sections}
        loggingOut={loggingOut}
        onNavigate={closeMenu}
        onLogout={() => void handleLogout()}
      />
      {menuOpen && <div className="app-shell__overlay" onClick={closeMenu} aria-hidden="true" />}

      <div className="app-shell__main">
        <header className="topbar">
          <button
            type="button"
            className="topbar__menu"
            aria-controls={SIDEBAR_ID}
            aria-expanded={menuOpen}
            aria-label={menuOpen ? 'Fechar menu' : 'Abrir menu'}
            onClick={() => setMenuOpen((v) => !v)}
          >
            <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
              <path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </button>
          <Logo className="topbar__logo" />
          {hasPermission('contas:gerenciar') && <AlertasSino />}
          <Link to="/meu-perfil" className="topbar__senha" title="Meu perfil e dados pessoais" aria-label="Meu perfil e dados pessoais">
            <UserRound size={20} aria-hidden="true" />
          </Link>
          <Link to="/trocar-senha" className="topbar__senha" title="Alterar senha" aria-label="Alterar senha">
            <KeyRound size={20} aria-hidden="true" />
          </Link>
          {user && <UserChip nome={user.nome} perfil={user.perfil} />}
        </header>

        <main id="conteudo" className="content" tabIndex={-1}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
