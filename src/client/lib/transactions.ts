import { api } from './api';
import type { FormaPagamento, TipoConta, TipoMovimentacao } from '../types/domain';

export interface Transacao {
  id: number;
  tipo: TipoMovimentacao;
  valor: string;
  data: string;
  descricao: string;
  categoria: { id: number; nome: string; tipo: TipoMovimentacao };
  formaPagamento: FormaPagamento | null;
  observacoes: string | null;
  regra: { id: number; palavraChave: string } | null;
  criadoPor: { id: number; nome: string };
  conta: { id: number; tipo: TipoConta } | null;
  criadoEm: string;
  atualizadoEm: string;
}

export interface ListaTransacoes {
  itens: Transacao[];
  pagina: number;
  porPagina: number;
  total: number;
  totalPaginas: number;
  totais: { receitas: string; despesas: string; saldo: string };
}

export type OrdenarPor = 'data' | 'valor' | 'descricao' | 'criadoEm';
export type Ordem = 'asc' | 'desc';

// `type` (não interface) para ser aceito como query string em api.get.
export type FiltrosTransacoes = {
  de?: string;
  ate?: string;
  tipo?: TipoMovimentacao;
  categoriaId?: number;
  formaPagamento?: FormaPagamento;
  busca?: string;
  pagina?: number;
  porPagina?: number;
  ordenarPor?: OrdenarPor;
  ordem?: Ordem;
};

export interface TransacaoPayload {
  tipo: TipoMovimentacao;
  valor: string;
  data: string;
  descricao: string;
  categoriaId: number | null;
  formaPagamento: FormaPagamento | null;
  observacoes: string | null;
}

export interface SugestaoCategoria {
  categoria: { id: number; nome: string; tipo: TipoMovimentacao };
  regra: { id: number; palavraChave: string };
}

export const transactionsApi = {
  listar: (filtros: FiltrosTransacoes, signal?: AbortSignal) =>
    api.get<ListaTransacoes>('/transactions', { query: filtros, signal }),
  obter: (id: number, signal?: AbortSignal) => api.get<Transacao>(`/transactions/${id}`, { signal }),
  criar: (payload: TransacaoPayload) => api.post<Transacao>('/transactions', payload),
  atualizar: (id: number, payload: TransacaoPayload) => api.put<Transacao>(`/transactions/${id}`, payload),
  excluir: (id: number) => api.delete<null>(`/transactions/${id}`),
  sugerirCategoria: (descricao: string, tipo: TipoMovimentacao, signal?: AbortSignal) =>
    api.get<{ sugestao: SugestaoCategoria | null }>('/transactions/suggest-category', { query: { descricao, tipo }, signal }),
};
