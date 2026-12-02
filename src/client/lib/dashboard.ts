import { useEffect, useRef } from 'react';
import { api } from './api';
import type { TipoConta } from '../types/domain';

export interface Agregado {
  quantidade: number;
  valor: string;
}

export interface ContaProxima {
  id: number;
  tipo: TipoConta;
  descricao: string;
  contraparte: string;
  valor: string;
  vencimento: string;
  diasParaVencer: number;
}

export interface ResumoAberto {
  emAberto: Agregado;
  vencidas: Agregado;
  aVencer7Dias: Agregado;
  proxima: ContaProxima | null;
}

export interface CategoriaResumo {
  categoriaId: number | null;
  nome: string;
  valor: string;
  quantidade: number;
  percentual: number;
}

export interface EvolucaoMes {
  mes: string;
  entradas: string;
  saidas: string;
}

export interface Dashboard {
  mes: string;
  periodo: { de: string; ate: string };
  hoje: string;
  saldo: { atual: string; dataReferencia: string; mesAnterior: string; variacaoPercentual: number | null };
  receitas: Agregado;
  despesas: Agregado;
  resultado: { valor: string; margemPercentual: number | null };
  evolucao: EvolucaoMes[];
  despesasPorCategoria: CategoriaResumo[];
  receitasPorCategoria: CategoriaResumo[];
  contas: { receber: ResumoAberto; pagar: ResumoAberto };
  atualizadoEm: string;
}

export type Agrupamento = 'dia' | 'semana' | 'mes';

export const AGRUPAMENTO_OPCOES: Array<{ value: Agrupamento; label: string }> = [
  { value: 'dia', label: 'Por dia' },
  { value: 'semana', label: 'Por semana' },
  { value: 'mes', label: 'Por mês' },
];

export interface IntervaloFluxo {
  inicio: string;
  fim: string;
  saldoInicial: string;
  entradas: string;
  saidas: string;
  resultado: string;
  saldoFinal: string;
}

export interface ProjecaoDia {
  data: string;
  entradas: string;
  saidas: string;
  saldo: string;
}

export interface Projecao {
  de: string;
  ate: string;
  dias: number;
  saldoAtual: string;
  aReceber: Agregado;
  aPagar: Agregado;
  vencidas: { receber: Agregado; pagar: Agregado };
  saldoProjetado: string;
  serie: ProjecaoDia[];
}

export interface FluxoCaixa {
  de: string;
  ate: string;
  agrupar: Agrupamento;
  saldoInicial: string;
  intervalos: IntervaloFluxo[];
  totais: { entradas: string; saidas: string; resultado: string; saldoFinal: string };
  projecao: Projecao;
}

// `type` (não interface) para ser aceito como query string em api.get.
export type FiltroFluxo = { de?: string; ate?: string; agrupar?: Agrupamento };

export const dashboardApi = {
  obter: (mes: string, signal?: AbortSignal) => api.get<Dashboard>('/dashboard', { query: { mes }, signal }),
  fluxoCaixa: (filtro: FiltroFluxo, signal?: AbortSignal) => api.get<FluxoCaixa>('/dashboard/fluxo-caixa', { query: filtro, signal }),
};

const NOMES_MES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

function partesMes(mes: string): { ano: number; indice: number } {
  return { ano: Number(mes.slice(0, 4)), indice: Number(mes.slice(5, 7)) - 1 };
}

export function rotuloMes(mes: string): string {
  const { ano, indice } = partesMes(mes);
  return `${NOMES_MES[indice] ?? mes}/${ano}`;
}

export function rotuloMesCurto(mes: string): string {
  return (NOMES_MES[partesMes(mes).indice] ?? mes).slice(0, 3);
}

export function rotuloMesExtenso(mes: string): string {
  const { ano, indice } = partesMes(mes);
  return `${(NOMES_MES[indice] ?? mes).toLowerCase()} de ${ano}`;
}

export function mesAtual(hoje = new Date()): string {
  return `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}`;
}

export function ultimosMeses(quantidade = 12, hoje = new Date()): string[] {
  return Array.from({ length: quantidade }, (_, i) => mesAtual(new Date(hoje.getFullYear(), hoje.getMonth() - i, 1)));
}

export function isMes(v: string | null): v is string {
  return !!v && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
}

const percentual = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export function formatarPercentual(valor: number, sinal = false): string {
  const texto = `${percentual.format(valor)}%`;
  return sinal && valor > 0 ? `+${texto}` : texto;
}

export function plural(n: number, singular: string, pluralTexto: string): string {
  return `${n.toLocaleString('pt-BR')} ${n === 1 ? singular : pluralTexto}`;
}

const INTERVALO_MINIMO_MS = 5_000;

export function useAtualizacaoAutomatica(recarregar: () => void, intervaloMs: number): void {
  const ref = useRef(recarregar);
  ref.current = recarregar;
  const ultima = useRef(Date.now());

  useEffect(() => {
    const executar = (forcar: boolean) => {
      if (document.hidden) return;
      if (!forcar && Date.now() - ultima.current < INTERVALO_MINIMO_MS) return;
      ultima.current = Date.now();
      ref.current();
    };
    const aoFocar = () => executar(false);
    const timer = window.setInterval(() => executar(true), intervaloMs);

    document.addEventListener('visibilitychange', aoFocar);
    window.addEventListener('focus', aoFocar);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', aoFocar);
      window.removeEventListener('focus', aoFocar);
    };
  }, [intervaloMs]);
}
