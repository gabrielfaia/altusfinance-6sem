import type { Permissao } from '../../types/domain';

export interface NavItem {
  to: string;
  label: string;
  permissao: Permissao;
}

export interface NavSection {
  title: string;
  items: NavItem[];
}

export const NAV_SECTIONS: NavSection[] = [
  {
    title: 'Geral',
    items: [
      { to: '/', label: 'Dashboard', permissao: 'dashboard:visualizar' },
      { to: '/usuarios', label: 'Usuários', permissao: 'usuarios:gerenciar' },
      { to: '/auditoria', label: 'Auditoria', permissao: 'auditoria:consultar' },
    ],
  },
  {
    title: 'Financeiro',
    items: [
      { to: '/transacoes', label: 'Transações', permissao: 'transacoes:consultar' },
      { to: '/contas', label: 'Contas', permissao: 'contas:gerenciar' },
      { to: '/relatorios', label: 'Relatórios', permissao: 'relatorios:visualizar' },
      { to: '/metas', label: 'Metas', permissao: 'metas:visualizar' },
    ],
  },
];

export function navegacaoPara(permissoes: readonly Permissao[]): NavSection[] {
  return NAV_SECTIONS.map((s) => ({ ...s, items: s.items.filter((i) => permissoes.includes(i.permissao)) })).filter(
    (s) => s.items.length > 0,
  );
}
