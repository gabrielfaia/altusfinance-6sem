// Espelha os enums do Prisma no backend.
export type Perfil = 'ADMIN' | 'GESTOR' | 'FINANCEIRO';

export const PERFIL_LABEL: Record<Perfil, string> = {
  ADMIN: 'Administrador',
  GESTOR: 'Gestor',
  FINANCEIRO: 'Financeiro',
};

export type TipoMovimentacao = 'RECEITA' | 'DESPESA';

export const TIPO_LABEL: Record<TipoMovimentacao, string> = {
  RECEITA: 'Receita',
  DESPESA: 'Despesa',
};

export type FormaPagamento = 'PIX' | 'DINHEIRO' | 'CARTAO_CREDITO' | 'CARTAO_DEBITO' | 'BOLETO' | 'TRANSFERENCIA' | 'OUTRO';

export const FORMA_PAGAMENTO_LABEL: Record<FormaPagamento, string> = {
  PIX: 'Pix',
  DINHEIRO: 'Dinheiro',
  CARTAO_CREDITO: 'Cartão de crédito',
  CARTAO_DEBITO: 'Cartão de débito',
  BOLETO: 'Boleto',
  TRANSFERENCIA: 'Transferência',
  OUTRO: 'Outro',
};
export type TipoConta = 'PAGAR' | 'RECEBER';
export type StatusConta = 'PENDENTE' | 'PAGO' | 'VENCIDO';
export type Periodicidade = 'SEMANAL' | 'MENSAL' | 'TRIMESTRAL' | 'ANUAL';

export const PERIODICIDADE_LABEL: Record<Periodicidade, string> = {
  SEMANAL: 'Semanal',
  MENSAL: 'Mensal',
  TRIMESTRAL: 'Trimestral',
  ANUAL: 'Anual',
};

export const TIPO_MOVIMENTACAO_DA_CONTA: Record<TipoConta, TipoMovimentacao> = {
  PAGAR: 'DESPESA',
  RECEBER: 'RECEITA',
};

export function rotuloStatusConta(status: StatusConta, tipo: TipoConta): string {
  if (status === 'PAGO') return tipo === 'PAGAR' ? 'Pago' : 'Recebido';
  return status === 'VENCIDO' ? 'Vencida' : 'Pendente';
}
export type StatusRelatorio = 'AGUARDANDO_APROVACAO' | 'APROVADO' | 'REJEITADO';

// Espelha as chaves de src/server/config/permissions.ts.
export type Permissao =
  | 'dashboard:visualizar'
  | 'transacoes:consultar'
  | 'transacoes:registrar'
  | 'categorias:gerenciar'
  | 'contas:gerenciar'
  | 'relatorios:visualizar'
  | 'relatorios:gerar'
  | 'relatorios:aprovar'
  | 'metas:visualizar'
  | 'metas:gerenciar'
  | 'usuarios:gerenciar'
  | 'auditoria:consultar';

export interface AuthUser {
  id: number;
  nome: string;
  email: string;
  perfil: Perfil;
  mfaAtivo: boolean;
  trocarSenha: boolean;
  permissoes: Permissao[];
}

export type AcaoAuditoria =
  | 'CRIACAO'
  | 'EDICAO'
  | 'EXCLUSAO'
  | 'EXPORTACAO'
  | 'LOGIN'
  | 'LOGIN_FALHA'
  | 'LOGIN_BLOQUEADO'
  | 'LOGOUT'
  | 'ALTERACAO_PERFIL'
  | 'DESATIVACAO'
  | 'REATIVACAO'
  | 'APROVACAO'
  | 'REJEICAO'
  | 'BAIXA'
  | 'MFA_ATIVADO'
  | 'MFA_RECUPERACAO_USADA'
  | 'SENHA_REDEFINIDA'
  | 'SENHA_ALTERADA'
  | 'DESBLOQUEIO'
  | 'MFA_RESETADO'
  | 'ESTORNO'
  | 'ANONIMIZACAO';

export const ACAO_LABEL: Record<AcaoAuditoria, string> = {
  CRIACAO: 'Criação',
  EDICAO: 'Edição',
  EXCLUSAO: 'Exclusão',
  EXPORTACAO: 'Exportação',
  LOGIN: 'Login',
  LOGIN_FALHA: 'Falha de login',
  LOGIN_BLOQUEADO: 'Login bloqueado',
  LOGOUT: 'Logout',
  ALTERACAO_PERFIL: 'Alteração de perfil',
  DESATIVACAO: 'Desativação',
  REATIVACAO: 'Reativação',
  APROVACAO: 'Aprovação',
  REJEICAO: 'Rejeição',
  BAIXA: 'Baixa',
  MFA_ATIVADO: 'MFA ativado',
  MFA_RECUPERACAO_USADA: 'Código de recuperação usado',
  SENHA_REDEFINIDA: 'Senha redefinida',
  SENHA_ALTERADA: 'Senha alterada',
  DESBLOQUEIO: 'Desbloqueio',
  MFA_RESETADO: 'MFA redefinido',
  ESTORNO: 'Estorno',
  ANONIMIZACAO: 'Anonimização (LGPD)',
};
