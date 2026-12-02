import type { Perfil } from '@prisma/client';

// GESTOR vê contas a pagar/receber pelos relatórios (intencional), mas não acessa /api/accounts.
export const PERMISSOES = {
  'dashboard:visualizar': ['ADMIN', 'GESTOR', 'FINANCEIRO'],
  'transacoes:consultar': ['ADMIN', 'GESTOR', 'FINANCEIRO'],
  'transacoes:registrar': ['ADMIN', 'FINANCEIRO'],
  'categorias:gerenciar': ['ADMIN', 'FINANCEIRO'],
  'contas:gerenciar': ['ADMIN', 'FINANCEIRO'],
  'relatorios:visualizar': ['ADMIN', 'GESTOR', 'FINANCEIRO'],
  'relatorios:gerar': ['ADMIN', 'GESTOR', 'FINANCEIRO'],
  'relatorios:aprovar': ['ADMIN', 'GESTOR'],
  'metas:visualizar': ['ADMIN', 'GESTOR', 'FINANCEIRO'],
  'metas:gerenciar': ['ADMIN', 'GESTOR'],
  'usuarios:gerenciar': ['ADMIN'],
  'auditoria:consultar': ['ADMIN'],
} as const satisfies Record<string, readonly Perfil[]>;

export type Permissao = keyof typeof PERMISSOES;

export function perfisCom(permissao: Permissao): readonly Perfil[] {
  return PERMISSOES[permissao];
}

export function temPermissao(perfil: Perfil, permissao: Permissao): boolean {
  return perfisCom(permissao).includes(perfil);
}

export function permissoesDoPerfil(perfil: Perfil): Permissao[] {
  return (Object.keys(PERMISSOES) as Permissao[]).filter((p) => temPermissao(perfil, p));
}
