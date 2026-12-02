import { api } from './api';
import type { Perfil } from '../types/domain';

export interface Usuario {
  id: number;
  nome: string;
  email: string;
  perfil: Perfil;
  ativo: boolean;
  mfaAtivo: boolean;
  trocarSenha: boolean;
  bloqueado: boolean;
  bloqueadoAte: string | null;
  tentativasFalhas: number;
  ultimoAcesso: string | null;
  anonimizado: boolean;
  anonimizadoEm: string | null;
  criadoEm: string;
  atualizadoEm: string;
}

export interface ListaUsuarios {
  itens: Usuario[];
  pagina: number;
  porPagina: number;
  total: number;
  totalPaginas: number;
}

export type StatusUsuario = 'ativo' | 'inativo';

// `type` (não interface) para ser aceito como query string em api.get.
export type FiltrosUsuarios = {
  busca?: string;
  perfil?: Perfil;
  status?: StatusUsuario;
  pagina?: number;
  porPagina?: number;
};

export interface UsuarioPayload {
  nome: string;
  email: string;
  perfil: Perfil;
}

export interface UsuarioComSenha {
  usuario: Usuario;
  senhaTemporaria: string;
}

export const usersApi = {
  listar: (filtros: FiltrosUsuarios, signal?: AbortSignal) => api.get<ListaUsuarios>('/users', { query: filtros, signal }),
  obter: (id: number, signal?: AbortSignal) => api.get<Usuario>(`/users/${id}`, { signal }),
  criar: (payload: UsuarioPayload) => api.post<UsuarioComSenha>('/users', payload),
  atualizar: (id: number, payload: UsuarioPayload) => api.put<Usuario>(`/users/${id}`, payload),
  desativar: (id: number) => api.post<Usuario>(`/users/${id}/desativar`),
  reativar: (id: number) => api.post<Usuario>(`/users/${id}/reativar`),
  redefinirSenha: (id: number) => api.post<UsuarioComSenha>(`/users/${id}/redefinir-senha`),
  desbloquear: (id: number) => api.post<Usuario>(`/users/${id}/desbloquear`),
  resetarMfa: (id: number) => api.post<Usuario>(`/users/${id}/resetar-mfa`),
  anonimizar: (id: number, confirmacao: string) => api.post<Usuario>(`/users/${id}/anonimizar`, { confirmacao }),
};

export const PALAVRA_ANONIMIZAR = 'ANONIMIZAR';
