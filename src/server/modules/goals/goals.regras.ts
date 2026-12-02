import { Prisma, type SentidoMeta, type TipoMeta, type TipoMovimentacao, type UnidadeMeta } from '@prisma/client';
import { toIsoDate } from '../../lib/schemas';
import { diferencaEmDias, fimDoMes, inicioDoMes, somarDias } from '../../lib/datas';
import { percentual } from '../dashboard/dashboard.service';

type Decimal = Prisma.Decimal;

// OUTRO continua no enum por compatibilidade, mas é recusado.
export const TIPOS_META = [
  'FATURAMENTO',
  'TETO_DESPESAS',
  'LUCRO',
  'MARGEM_LUCRO',
  'CRESCIMENTO_RECEITA',
  'INADIMPLENCIA',
] as const satisfies readonly TipoMeta[];
export type TipoMetaSuportado = (typeof TIPOS_META)[number];

export function isTipoSuportado(tipo: TipoMeta): tipo is TipoMetaSuportado {
  return (TIPOS_META as readonly string[]).includes(tipo);
}

export const SITUACOES = ['ATINGIDA', 'NO_RITMO', 'EM_RISCO', 'NAO_ATINGIDA', 'FUTURA', 'SEM_DADOS'] as const;
export type SituacaoMeta = (typeof SITUACOES)[number];

export const FASES = ['FUTURA', 'ANDAMENTO', 'ENCERRADA'] as const;
export type FaseMeta = (typeof FASES)[number];

export type ModoProgresso = 'ATINGIMENTO' | 'CONSUMO';

export const TOLERANCIA = 0.1;

export interface RegraTipo {
  nome: string;
  unidade: UnidadeMeta;
  sentido: SentidoMeta;
  acumulado: boolean;
  monotono: boolean;
  categoria: TipoMovimentacao | null;
  maximoPercentual: number | null;
}

export const REGRAS_TIPO: Record<TipoMetaSuportado, RegraTipo> = {
  FATURAMENTO: {
    nome: 'Receita mínima',
    unidade: 'MOEDA',
    sentido: 'MAIOR_MELHOR',
    acumulado: true,
    monotono: true,
    categoria: 'RECEITA',
    maximoPercentual: null,
  },
  TETO_DESPESAS: {
    nome: 'Teto de despesas',
    unidade: 'MOEDA',
    sentido: 'MENOR_MELHOR',
    acumulado: true,
    monotono: true,
    categoria: 'DESPESA',
    maximoPercentual: null,
  },
  LUCRO: {
    nome: 'Lucro mínimo',
    unidade: 'MOEDA',
    sentido: 'MAIOR_MELHOR',
    acumulado: true,
    monotono: false,
    categoria: null,
    maximoPercentual: null,
  },
  MARGEM_LUCRO: {
    nome: 'Margem de lucro mínima',
    unidade: 'PERCENTUAL',
    sentido: 'MAIOR_MELHOR',
    acumulado: false,
    monotono: false,
    categoria: null,
    maximoPercentual: 100,
  },
  CRESCIMENTO_RECEITA: {
    nome: 'Crescimento da receita',
    unidade: 'PERCENTUAL',
    sentido: 'MAIOR_MELHOR',
    acumulado: false,
    monotono: false,
    categoria: null,
    maximoPercentual: 1000,
  },
  INADIMPLENCIA: {
    nome: 'Limite de inadimplência',
    unidade: 'PERCENTUAL',
    sentido: 'MENOR_MELHOR',
    acumulado: false,
    monotono: false,
    categoria: null,
    maximoPercentual: 100,
  },
};

export interface Janela {
  fase: FaseMeta;
  dias: number;
  diasDecorridos: number;
  fracao: number;
  corte: Date | null;
}

export function janela(de: Date, ate: Date, hoje: Date): Janela {
  const dias = diferencaEmDias(de, ate) + 1;
  if (hoje.getTime() < de.getTime()) return { fase: 'FUTURA', dias, diasDecorridos: 0, fracao: 0, corte: null };
  if (hoje.getTime() > ate.getTime()) return { fase: 'ENCERRADA', dias, diasDecorridos: dias, fracao: 1, corte: ate };
  const diasDecorridos = diferencaEmDias(de, hoje) + 1;
  return { fase: 'ANDAMENTO', dias, diasDecorridos, fracao: diasDecorridos / dias, corte: hoje };
}

function mesesInteiros(de: Date, ate: Date): number | null {
  if (de.getUTCDate() !== 1 || toIsoDate(fimDoMes(ate)) !== toIsoDate(ate)) return null;
  return (ate.getUTCFullYear() - de.getUTCFullYear()) * 12 + (ate.getUTCMonth() - de.getUTCMonth()) + 1;
}

export function periodoAnterior(de: Date, ate: Date): { de: Date; ate: Date } {
  const meses = mesesInteiros(de, ate);
  if (meses !== null) return { de: inicioDoMes(de, -meses), ate: somarDias(de, -1) };
  const dias = diferencaEmDias(de, ate) + 1;
  return { de: somarDias(de, -dias), ate: somarDias(de, -1) };
}

// Com o período em andamento, compara só os primeiros `diasDecorridos` dias do anterior.
export function trechoComparavel(anterior: { de: Date; ate: Date }, diasDecorridos: number): { de: Date; ate: Date } {
  const corte = somarDias(anterior.de, Math.max(0, diasDecorridos - 1));
  return { de: anterior.de, ate: corte.getTime() > anterior.ate.getTime() ? anterior.ate : corte };
}

export type TipoPeriodo = 'MENSAL' | 'TRIMESTRAL' | 'ANUAL' | 'PERSONALIZADO';

export function tipoPeriodo(de: Date, ate: Date): TipoPeriodo {
  const meses = mesesInteiros(de, ate);
  if (meses === 1) return 'MENSAL';
  if (meses === 3 && de.getUTCMonth() % 3 === 0) return 'TRIMESTRAL';
  if (meses === 12 && de.getUTCMonth() === 0) return 'ANUAL';
  return 'PERSONALIZADO';
}

export interface EntradaSituacao {
  regra: Pick<RegraTipo, 'sentido' | 'acumulado' | 'monotono'>;
  alvo: Decimal;
  realizado: Decimal | null;
  janela: Pick<Janela, 'fase' | 'fracao'>;
}

export function alvoProRata(e: Pick<EntradaSituacao, 'regra' | 'alvo' | 'janela'>): Decimal | null {
  if (!e.regra.acumulado || e.janela.fase !== 'ANDAMENTO') return null;
  return e.alvo.times(e.janela.fracao).toDecimalPlaces(2);
}

export function avaliarSituacao(e: EntradaSituacao): SituacaoMeta {
  const { regra, alvo, realizado, janela: j } = e;
  if (j.fase === 'FUTURA') return 'FUTURA';
  if (realizado === null) return 'SEM_DADOS';

  const maior = regra.sentido === 'MAIOR_MELHOR';
  const cumpre = maior ? realizado.gte(alvo) : realizado.lte(alvo);
  if (j.fase === 'ENCERRADA') return cumpre ? 'ATINGIDA' : 'NAO_ATINGIDA';

  if (regra.acumulado) {
    const esperado = alvo.times(j.fracao);
    if (maior) {
      if (cumpre) return regra.monotono ? 'ATINGIDA' : 'NO_RITMO';
      return realizado.gte(esperado.times(1 - TOLERANCIA)) ? 'NO_RITMO' : 'EM_RISCO';
    }
    if (!cumpre) return regra.monotono ? 'NAO_ATINGIDA' : 'EM_RISCO';
    return realizado.lte(esperado.times(1 + TOLERANCIA)) ? 'NO_RITMO' : 'EM_RISCO';
  }

  if (cumpre) return 'NO_RITMO';
  const perto = maior ? realizado.gte(alvo.times(1 - TOLERANCIA)) : realizado.lte(alvo.times(1 + TOLERANCIA));
  return perto ? 'NO_RITMO' : 'EM_RISCO';
}

export function modoProgresso(regra: Pick<RegraTipo, 'sentido' | 'acumulado'>): ModoProgresso {
  return regra.sentido === 'MENOR_MELHOR' && regra.acumulado ? 'CONSUMO' : 'ATINGIMENTO';
}

// Pode passar de 100 ou ser negativo (a tela limita a largura).
export function percentualProgresso(regra: Pick<RegraTipo, 'sentido' | 'acumulado'>, alvo: Decimal, realizado: Decimal | null): number | null {
  if (realizado === null) return null;
  if (regra.sentido === 'MAIOR_MELHOR' || regra.acumulado) return percentual(realizado, alvo);
  // Limite de taxa ("abaixo de" em %): dentro do limite = 100%; acima, quanto o limite representa do realizado.
  if (realizado.lte(alvo)) return 100;
  return percentual(alvo, realizado);
}
