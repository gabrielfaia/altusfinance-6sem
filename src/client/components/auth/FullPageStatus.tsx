import type { ReactNode } from 'react';

interface FullPageStatusProps {
  children: ReactNode;
  busy?: boolean;
}

export function FullPageStatus({ children, busy = false }: FullPageStatusProps) {
  return (
    <div className="full-status" role={busy ? 'status' : undefined} aria-busy={busy || undefined}>
      {busy && <span className="full-status__spinner" aria-hidden="true" />}
      <div className="full-status__content">{children}</div>
    </div>
  );
}
