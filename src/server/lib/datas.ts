import type { Periodicidade } from '@prisma/client';

// "Hoje" é sempre o dia civil em America/Sao_Paulo, independente do fuso do servidor.
export const FUSO_NEGOCIO = 'America/Sao_Paulo';

const MS_DIA = 86_400_000;

const formatoDia = new Intl.DateTimeFormat('en-CA', {
  timeZone: FUSO_NEGOCIO,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function hojeIso(agora: Date = new Date()): string {
  const partes = formatoDia.formatToParts(agora);
  const valor = (tipo: Intl.DateTimeFormatPartTypes) => partes.find((p) => p.type === tipo)?.value ?? '';
  return `${valor('year')}-${valor('month')}-${valor('day')}`;
}

export function hojeData(agora: Date = new Date()): Date {
  return new Date(`${hojeIso(agora)}T00:00:00.000Z`);
}

export function somarDias(data: Date, dias: number): Date {
  return new Date(data.getTime() + dias * MS_DIA);
}

export function diferencaEmDias(a: Date, b: Date): number {
  return Math.round((b.getTime() - a.getTime()) / MS_DIA);
}

function ultimoDiaDoMes(ano: number, mes0: number): number {
  return new Date(Date.UTC(ano, mes0 + 1, 0)).getUTCDate();
}

export function inicioDoMes(data: Date, meses = 0): Date {
  return new Date(Date.UTC(data.getUTCFullYear(), data.getUTCMonth() + meses, 1));
}

export function fimDoMes(data: Date): Date {
  return new Date(Date.UTC(data.getUTCFullYear(), data.getUTCMonth() + 1, 0));
}

// Semana ISO, igual ao date_trunc('week') do PostgreSQL.
export function inicioDaSemana(data: Date): Date {
  return somarDias(data, -((data.getUTCDay() + 6) % 7));
}

export function mesIso(data: Date): string {
  return data.toISOString().slice(0, 7);
}

const MESES_POR_PERIODICIDADE: Record<Exclude<Periodicidade, 'SEMANAL'>, number> = {
  MENSAL: 1,
  TRIMESTRAL: 3,
  ANUAL: 12,
};

// Usa o dia base da série limitado ao fim do mês de destino: 31/01 → 28/02 → 31/03.
export function proximoVencimento(atual: Date, periodicidade: Periodicidade, diaBase?: number | null): Date {
  if (periodicidade === 'SEMANAL') return somarDias(atual, 7);
  const meses = MESES_POR_PERIODICIDADE[periodicidade];
  const totalMeses = atual.getUTCFullYear() * 12 + atual.getUTCMonth() + meses;
  const ano = Math.floor(totalMeses / 12);
  const mes0 = totalMeses % 12;
  const dia = Math.min(diaBase && diaBase >= 1 && diaBase <= 31 ? diaBase : atual.getUTCDate(), ultimoDiaDoMes(ano, mes0));
  return new Date(Date.UTC(ano, mes0, dia));
}
