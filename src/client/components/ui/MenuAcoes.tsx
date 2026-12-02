import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { Ellipsis, type LucideIcon } from 'lucide-react';

export interface ItemMenu {
  chave: string;
  label: string;
  icone: LucideIcon;
  perigo?: boolean;
  onSelect: () => void;
}

// Posição fixa: a tabela tem overflow e cortaria um menu absoluto nas últimas linhas.
export function MenuAcoes({ rotulo, itens }: { rotulo: string; itens: ItemMenu[] }) {
  const [aberto, setAberto] = useState(false);
  const [posicao, setPosicao] = useState<CSSProperties>({});
  const botaoRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!aberto || !botaoRef.current) return;
    const r = botaoRef.current.getBoundingClientRect();
    const right = Math.max(8, window.innerWidth - r.right);
    const abaixo = r.bottom + 8 + 48 * itens.length < window.innerHeight;
    setPosicao(abaixo ? { top: r.bottom + 4, right } : { bottom: window.innerHeight - r.top + 4, right });
  }, [aberto, itens.length]);

  useEffect(() => {
    if (!aberto) return;
    const fechar = () => setAberto(false);
    const onMouseDown = (e: MouseEvent) => {
      const alvo = e.target as Node;
      if (!menuRef.current?.contains(alvo) && !botaoRef.current?.contains(alvo)) fechar();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        fechar();
        botaoRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', fechar, true);
    window.addEventListener('resize', fechar);
    menuRef.current?.querySelector('button')?.focus();
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', fechar, true);
      window.removeEventListener('resize', fechar);
    };
  }, [aberto]);

  if (itens.length === 0) return null;

  return (
    <>
      <button
        ref={botaoRef}
        type="button"
        className="usr-mais"
        aria-label={rotulo}
        title="Mais ações"
        aria-expanded={aberto}
        aria-haspopup="true"
        onClick={() => setAberto((v) => !v)}
      >
        <Ellipsis size={20} aria-hidden="true" />
      </button>
      {aberto && (
        <div ref={menuRef} className="usr-menu" style={posicao}>
          <ul>
            {itens.map((item) => {
              const Icone = item.icone;
              return (
                <li key={item.chave}>
                  <button
                    type="button"
                    className={['usr-menu__item', item.perigo && 'usr-menu__item--perigo'].filter(Boolean).join(' ')}
                    onClick={() => {
                      setAberto(false);
                      item.onSelect();
                    }}
                  >
                    <Icone size={16} aria-hidden="true" />
                    {item.label}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </>
  );
}
