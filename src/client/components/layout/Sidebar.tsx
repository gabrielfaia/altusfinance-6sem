import { NavLink, Link } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import { Logo } from './Logo';
import type { NavSection } from './navigation';

interface SidebarProps {
  id: string;
  open: boolean;
  sections: NavSection[];
  loggingOut?: boolean;
  onNavigate: () => void;
  onLogout: () => void;
}

export function Sidebar({ id, open, sections, loggingOut = false, onNavigate, onLogout }: SidebarProps) {
  return (
    <aside id={id} className={['sidebar', open && 'sidebar--open'].filter(Boolean).join(' ')} aria-label="Menu principal">
      <Link to="/" className="sidebar__brand" onClick={onNavigate}>
        <Logo className="sidebar__logo" />
      </Link>

      <nav className="sidebar__nav">
        {sections.map((section) => (
          <div key={section.title} className="sidebar__section">
            <h2 className="sidebar__section-title">{section.title}</h2>
            <ul className="sidebar__list">
              {section.items.map((item) => (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    end={item.to === '/'}
                    className={({ isActive }) => ['sidebar__link', isActive && 'sidebar__link--active'].filter(Boolean).join(' ')}
                    onClick={onNavigate}
                  >
                    {item.label}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      <div className="sidebar__footer">
        <button
          type="button"
          className="sidebar__link sidebar__logout"
          onClick={onLogout}
          disabled={loggingOut}
          aria-busy={loggingOut || undefined}
        >
          <LogOut size={20} strokeWidth={2} aria-hidden="true" />
          <span>{loggingOut ? 'Saindo…' : 'Sair'}</span>
        </button>
      </div>
    </aside>
  );
}
