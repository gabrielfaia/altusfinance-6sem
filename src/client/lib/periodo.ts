import { dataLocalIso } from './format';

export type PeriodoPreset = 'mes-atual' | 'mes-anterior' | 'ultimos-3' | 'ultimos-6' | 'ano' | 'todos' | 'personalizado';

export const PERIODO_OPCOES: Array<{ value: PeriodoPreset; label: string }> = [
  { value: 'mes-atual', label: 'Este mês' },
  { value: 'mes-anterior', label: 'Mês anterior' },
  { value: 'ultimos-3', label: 'Últimos 3 meses' },
  { value: 'ultimos-6', label: 'Últimos 6 meses' },
  { value: 'ano', label: 'Este ano' },
  { value: 'todos', label: 'Todo o período' },
  { value: 'personalizado', label: 'Personalizado…' },
];

export const PERIODO_PADRAO: PeriodoPreset = 'mes-atual';

export function isPeriodoPreset(v: string | null): v is PeriodoPreset {
  return PERIODO_OPCOES.some((o) => o.value === v);
}

function intervaloMeses(base: Date, mesesAtras: number, ateMesAnterior = false): { de: string; ate: string } {
  const inicio = new Date(base.getFullYear(), base.getMonth() - mesesAtras, 1);
  const fimMes = ateMesAnterior ? base.getMonth() : base.getMonth() + 1;
  const fim = new Date(base.getFullYear(), fimMes, 0); // dia 0 = último dia do mês anterior
  return { de: dataLocalIso(inicio), ate: dataLocalIso(fim) };
}

export function intervaloDoPreset(preset: PeriodoPreset, hoje = new Date()): { de?: string; ate?: string } {
  switch (preset) {
    case 'mes-atual':
      return intervaloMeses(hoje, 0);
    case 'mes-anterior':
      return intervaloMeses(hoje, 1, true);
    case 'ultimos-3':
      return intervaloMeses(hoje, 2);
    case 'ultimos-6':
      return intervaloMeses(hoje, 5);
    case 'ano':
      return { de: `${hoje.getFullYear()}-01-01`, ate: `${hoje.getFullYear()}-12-31` };
    default:
      return {};
  }
}
