import type { Perfil } from '../../types/domain';
import { PERFIL_LABEL } from '../../types/domain';

interface UserChipProps {
  nome: string;
  perfil: Perfil;
}

function initials(nome: string): string {
  const parts = nome.trim().split(/\s+/);
  const first = parts[0]?.[0] ?? '';
  const last = parts.length > 1 ? parts[parts.length - 1][0] : '';
  return (first + last).toUpperCase();
}

export function UserChip({ nome, perfil }: UserChipProps) {
  return (
    <div className="user-chip">
      <span className="user-chip__avatar" aria-hidden="true">
        {initials(nome)}
      </span>
      <span className="user-chip__info">
        <span className="user-chip__name">{nome}</span>
        <span className="user-chip__role">{PERFIL_LABEL[perfil]}</span>
      </span>
    </div>
  );
}
