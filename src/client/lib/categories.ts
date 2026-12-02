import { api } from './api';
import type { TipoMovimentacao } from '../types/domain';

export interface Regra {
  id: number;
  palavraChave: string;
  prioridade: number;
}

export interface Categoria {
  id: number;
  nome: string;
  tipo: TipoMovimentacao;
  ativa: boolean;
  totalTransacoes: number;
  regras: Regra[];
}

export const categoriesApi = {
  listar: (filtro: { tipo?: TipoMovimentacao; incluirInativas?: boolean } = {}, signal?: AbortSignal) =>
    api.get<{ itens: Categoria[] }>('/categories', {
      query: { tipo: filtro.tipo, incluirInativas: filtro.incluirInativas ? 'true' : undefined },
      signal,
    }),
  criar: (nome: string, tipo: TipoMovimentacao) => api.post<Categoria>('/categories', { nome, tipo }),
  atualizar: (id: number, dados: { nome?: string; ativa?: boolean }) => api.put<Categoria>(`/categories/${id}`, dados),
  excluir: (id: number) => api.delete<null>(`/categories/${id}`),
  criarRegra: (categoriaId: number, palavraChave: string, prioridade = 0) =>
    api.post<Regra>(`/categories/${categoriaId}/rules`, { palavraChave, prioridade }),
  excluirRegra: (categoriaId: number, regraId: number) => api.delete<null>(`/categories/${categoriaId}/rules/${regraId}`),
};
