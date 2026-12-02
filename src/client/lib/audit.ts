import { api } from './api';
import { formatarDataHora, formatarMoeda } from './format';
import { ACAO_LABEL, PERFIL_LABEL, PERIODICIDADE_LABEL, TIPO_LABEL, FORMA_PAGAMENTO_LABEL, type AcaoAuditoria } from '../types/domain';

const STATUS_CONTA_LABEL: Record<string, string> = { PENDENTE: 'Em aberto', PAGO: 'Pago', VENCIDO: 'Vencida' };

export type JsonValue = string | number | boolean | null | JsonValue[] | { [k: string]: JsonValue };

export interface Alteracao {
  campo: string;
  antes: JsonValue;
  depois: JsonValue;
}

export interface LogAuditoria {
  id: number;
  criadoEm: string;
  acao: AcaoAuditoria;
  entidade: string;
  entidadeId: string | null;
  descricao: string | null;
  usuario: { id: number; nome: string } | null;
  usuarioEmail: string | null;
  alteracoes: Alteracao[];
}

export interface LogAuditoriaDetalhe extends LogAuditoria {
  dadosAntes: JsonValue;
  dadosDepois: JsonValue;
  ip: string | null;
  userAgent: string | null;
}

export interface ListaAuditoria {
  itens: LogAuditoria[];
  pagina: number;
  porPagina: number;
  total: number;
  totalPaginas: number;
}

export type FiltrosAuditoria = {
  de?: string;
  ate?: string;
  usuarioId?: number;
  acao?: AcaoAuditoria;
  entidade?: string;
  busca?: string;
  pagina?: number;
  porPagina?: number;
};

export const auditApi = {
  listar: (filtros: FiltrosAuditoria, signal?: AbortSignal) => api.get<ListaAuditoria>('/audit', { query: filtros, signal }),
  obter: (id: number, signal?: AbortSignal) => api.get<LogAuditoriaDetalhe>(`/audit/${id}`, { signal }),
};

export const ACOES: AcaoAuditoria[] = Object.keys(ACAO_LABEL) as AcaoAuditoria[];

export const ENTIDADE_LABEL: Record<string, string> = {
  User: 'Usuário',
  Auth: 'Acesso (login)',
  Transaction: 'Transação',
  Category: 'Categoria',
  CategoryRule: 'Regra de categorização',
  Account: 'Conta a pagar/receber',
  Report: 'Relatório',
  Goal: 'Meta financeira',
  AuditLog: 'Auditoria (retenção LGPD)',
};

export function rotuloEntidade(entidade: string): string {
  return ENTIDADE_LABEL[entidade] ?? entidade;
}

const CAMPO_LABEL: Record<string, string> = {
  nome: 'Nome',
  email: 'E-mail',
  perfil: 'Perfil',
  ativo: 'Situação',
  ativa: 'Situação',
  mfaAtivo: 'MFA',
  trocarSenha: 'Troca de senha pendente',
  tentativasFalhas: 'Tentativas inválidas',
  bloqueadoAte: 'Bloqueado até',
  anonimizado: 'Anonimizado',
  registrosDeAuditoriaAjustados: 'Registros de auditoria ajustados',
  registros: 'Registros',
  prazoDias: 'Prazo (dias)',
  anterioresA: 'Anteriores a',
  tipo: 'Tipo',
  valor: 'Valor',
  data: 'Data',
  descricao: 'Descrição',
  categoriaId: 'Categoria (id)',
  categoria: 'Categoria',
  formaPagamento: 'Forma de pagamento',
  observacoes: 'Observações',
  regraId: 'Regra (id)',
  excluidoEm: 'Excluído em',
  palavraChave: 'Palavra-chave',
  prioridade: 'Prioridade',
  regras: 'Regras',
  contraparte: 'Fornecedor/cliente',
  vencimento: 'Vencimento',
  status: 'Status',
  recorrente: 'Recorrente',
  periodicidade: 'Periodicidade',
  pagoEm: 'Pago em',
  valorPago: 'Valor pago',
  transacaoId: 'Transação (id)',
  recorrenciaOrigemId: 'Recorrência de (id)',
  contaId: 'Conta (id)',
  titulo: 'Título',
  formato: 'Formato',
  periodo: 'Período',
  filtros: 'Filtros',
  motivoRejeicao: 'Motivo da rejeição',
  geradoPorId: 'Gerado por (id)',
  decididoPorId: 'Decidido por (id)',
  decididoEm: 'Decidido em',
  bytes: 'Tamanho do arquivo (bytes)',
  valorAlvo: 'Valor-alvo',
  unidade: 'Unidade',
  sentido: 'Sentido',
  periodoInicio: 'Início do período',
  periodoFim: 'Fim do período',
};

export function rotuloCampo(campo: string): string {
  return CAMPO_LABEL[campo] ?? campo;
}

const ISO_INSTANTE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const ISO_DATA = /^\d{4}-\d{2}-\d{2}$/;

export function formatarValorCampo(campo: string, valor: JsonValue | undefined): string {
  if (valor === null || valor === undefined || valor === '') return '–';
  if (typeof valor === 'boolean') {
    if (campo === 'ativo' || campo === 'ativa') return valor ? 'Ativo' : 'Desativado';
    if (campo === 'mfaAtivo') return valor ? 'Ativo' : 'Inativo';
    return valor ? 'Sim' : 'Não';
  }
  if (typeof valor === 'string') {
    if ((campo === 'valor' || campo === 'valorPago') && /^-?\d+(\.\d+)?$/.test(valor)) return formatarMoeda(valor);
    if (campo === 'tipo' && (valor === 'PAGAR' || valor === 'RECEBER')) return valor === 'PAGAR' ? 'A pagar' : 'A receber';
    if (campo === 'status' && valor in STATUS_CONTA_LABEL) return STATUS_CONTA_LABEL[valor];
    if (campo === 'periodicidade' && valor in PERIODICIDADE_LABEL) return PERIODICIDADE_LABEL[valor as keyof typeof PERIODICIDADE_LABEL];
    if (campo === 'perfil' && valor in PERFIL_LABEL) return PERFIL_LABEL[valor as keyof typeof PERFIL_LABEL];
    if (campo === 'tipo' && valor in TIPO_LABEL) return TIPO_LABEL[valor as keyof typeof TIPO_LABEL];
    if (campo === 'formaPagamento' && valor in FORMA_PAGAMENTO_LABEL) {
      return FORMA_PAGAMENTO_LABEL[valor as keyof typeof FORMA_PAGAMENTO_LABEL];
    }
    if (ISO_INSTANTE.test(valor)) return formatarDataHora(valor);
    if (ISO_DATA.test(valor)) return `${valor.slice(8, 10)}/${valor.slice(5, 7)}/${valor.slice(0, 4)}`;
    return valor;
  }
  if (typeof valor === 'number') return String(valor);
  if (Array.isArray(valor)) return `${valor.length} ${valor.length === 1 ? 'item' : 'itens'}`;
  return JSON.stringify(valor);
}

export function ehObjeto(v: JsonValue | undefined): v is { [k: string]: JsonValue } {
  return v !== null && v !== undefined && typeof v === 'object' && !Array.isArray(v);
}

export function resumoAlteracoes(log: LogAuditoria): string {
  const alt = log.alteracoes;
  const semNome = new Set(['perfil', 'ativo', 'ativa']);

  if (log.acao === 'CRIACAO' && alt.length > 0 && alt.every((a) => a.antes === null)) {
    const valor = alt.find((a) => a.campo === 'valor');
    return `– → ${valor ? formatarValorCampo('valor', valor.depois) : 'criado'}`;
  }
  if (log.acao === 'EXCLUSAO' && alt.length > 0) {
    const valor = alt.find((a) => a.campo === 'valor');
    if (valor) return `${formatarValorCampo('valor', valor.antes)} → –`;
    if (alt.every((a) => a.depois === null)) return 'excluído';
  }
  if (alt.length > 0) {
    const ordem = ['perfil', 'ativo', 'ativa', 'valor', 'mfaAtivo', 'trocarSenha', 'bloqueadoAte'];
    const principal = [...alt].sort((a, b) => {
      const ia = ordem.indexOf(a.campo);
      const ib = ordem.indexOf(b.campo);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    })[0];
    const texto = `${formatarValorCampo(principal.campo, principal.antes)} → ${formatarValorCampo(principal.campo, principal.depois)}`;
    const prefixo = semNome.has(principal.campo) ? '' : `${principal.campo === 'valor' ? 'valor' : rotuloCampo(principal.campo).toLowerCase()}: `;
    return `${prefixo}${texto}${alt.length > 1 ? ` (+${alt.length - 1})` : ''}`;
  }
  if (log.entidade === 'Auth' && log.descricao) return log.descricao;
  return '–';
}

export function registroDoLog(log: LogAuditoria): string {
  if (log.entidade === 'Auth') return log.usuarioEmail ?? '–';
  if (log.descricao) return log.descricao;
  return log.entidadeId ? `${rotuloEntidade(log.entidade)} #${log.entidadeId}` : rotuloEntidade(log.entidade);
}
