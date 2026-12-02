import { api } from './api';
import type { FormaPagamento, Periodicidade, StatusConta, TipoConta, TipoMovimentacao } from '../types/domain';

export interface Conta {
  id: number;
  tipo: TipoConta;
  descricao: string;
  contraparte: string;
  valor: string;
  vencimento: string;
  status: StatusConta;
  diasParaVencer: number | null;
  categoria: { id: number; nome: string; tipo: TipoMovimentacao; ativa: boolean } | null;
  recorrente: boolean;
  periodicidade: Periodicidade | null;
  observacoes: string | null;
  pagamento: { data: string; valor: string; formaPagamento: FormaPagamento | null; transacaoId: number | null } | null;
  recorrenciaOrigemId: number | null;
  proximaOcorrencia: { id: number; vencimento: string } | null;
  criadoPor: { id: number; nome: string };
  criadoEm: string;
  atualizadoEm: string;
}

export interface Agregado {
  quantidade: number;
  valor: string;
}

export interface ResumoContas {
  emAberto: Agregado;
  vencidas: Agregado;
  aVencer7Dias: Agregado;
  pagas: Agregado;
}

export interface ListaContas {
  itens: Conta[];
  pagina: number;
  porPagina: number;
  total: number;
  totalPaginas: number;
  hoje: string;
  resumo: ResumoContas;
}

export type StatusFiltro = 'PENDENTE' | 'VENCIDO' | 'PAGO' | 'ABERTO';
export type OrdenarContasPor = 'situacao' | 'vencimento' | 'valor' | 'descricao' | 'contraparte';

// `type` (não interface) para ser aceito como query string em api.get.
export type FiltrosContas = {
  tipo?: TipoConta;
  status?: StatusFiltro;
  de?: string;
  ate?: string;
  categoriaId?: number;
  busca?: string;
  pagina?: number;
  porPagina?: number;
  ordenarPor?: OrdenarContasPor;
  ordem?: 'asc' | 'desc';
};

export interface ContaPayload {
  tipo: TipoConta;
  descricao: string;
  contraparte: string;
  valor: string;
  vencimento: string;
  categoriaId: number;
  recorrente: boolean;
  periodicidade: Periodicidade | null;
  observacoes: string | null;
}

export interface BaixaPayload {
  dataPagamento: string;
  valorPago: string;
  formaPagamento: FormaPagamento | null;
  observacoes: string | null;
}

export interface BaixaResposta {
  conta: Conta;
  proximaOcorrencia: Conta | null;
}

export interface AlertaItem {
  id: number;
  tipo: TipoConta;
  descricao: string;
  contraparte: string;
  valor: string;
  vencimento: string;
  diasParaVencer: number;
}

export interface GrupoAlerta extends Agregado {
  itens: AlertaItem[];
}

export interface Alertas {
  hoje: string;
  dias: number;
  total: number;
  vencidas: GrupoAlerta;
  aVencer: GrupoAlerta;
}

export const accountsApi = {
  listar: (filtros: FiltrosContas, signal?: AbortSignal) => api.get<ListaContas>('/accounts', { query: filtros, signal }),
  obter: (id: number, signal?: AbortSignal) => api.get<Conta>(`/accounts/${id}`, { signal }),
  criar: (payload: ContaPayload) => api.post<Conta>('/accounts', payload),
  atualizar: (id: number, payload: ContaPayload) => api.put<Conta>(`/accounts/${id}`, payload),
  excluir: (id: number) => api.delete<null>(`/accounts/${id}`),
  baixar: (id: number, payload: BaixaPayload) => api.post<BaixaResposta>(`/accounts/${id}/baixar`, payload),
  estornar: (id: number) => api.post<Conta>(`/accounts/${id}/estornar`),
  alertas: (dias = 3, signal?: AbortSignal) => api.get<Alertas>('/accounts/alertas', { query: { dias }, signal }),
};

export function descreverPrazo(dias: number): string {
  if (dias === 0) return 'Vence hoje';
  if (dias === 1) return 'Vence amanhã';
  if (dias > 1) return `Vence em ${dias} dias`;
  if (dias === -1) return 'Venceu ontem';
  return `Vencida há ${-dias} dias`;
}
