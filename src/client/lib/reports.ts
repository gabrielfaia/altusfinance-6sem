import { api, baixarArquivo } from './api';
import type { StatusRelatorio, TipoMovimentacao } from '../types/domain';

export type TipoRelatorio =
  | 'RECEITAS'
  | 'DESPESAS'
  | 'FLUXO_CAIXA'
  | 'CONTAS_PAGAR'
  | 'CONTAS_RECEBER'
  | 'CATEGORIAS'
  | 'COMPARATIVO_MENSAL'
  | 'DRE'
  | 'INADIMPLENCIA'
  | 'PROJECAO';

export type FormatoRelatorio = 'PDF' | 'XLSX';
export type StatusContaFiltro = 'PENDENTE' | 'VENCIDO' | 'PAGO' | 'ABERTO';

export const TIPOS_RELATORIO: Array<{ value: TipoRelatorio; label: string }> = [
  { value: 'RECEITAS', label: 'Receitas' },
  { value: 'DESPESAS', label: 'Despesas' },
  { value: 'FLUXO_CAIXA', label: 'Fluxo de caixa' },
  { value: 'CONTAS_PAGAR', label: 'Contas a pagar' },
  { value: 'CONTAS_RECEBER', label: 'Contas a receber' },
  { value: 'CATEGORIAS', label: 'Categorias financeiras' },
  { value: 'COMPARATIVO_MENSAL', label: 'Comparativo mensal' },
  { value: 'DRE', label: 'DRE simplificado' },
  { value: 'INADIMPLENCIA', label: 'Inadimplência' },
  { value: 'PROJECAO', label: 'Projeção financeira (90 dias)' },
];

export const FORMATO_LABEL: Record<FormatoRelatorio, string> = { PDF: 'PDF', XLSX: 'Excel' };

export const STATUS_RELATORIO_LABEL: Record<StatusRelatorio, string> = {
  AGUARDANDO_APROVACAO: 'Aguardando aprovação',
  APROVADO: 'Aprovado',
  REJEITADO: 'Rejeitado',
};

export interface FiltrosAplicaveis {
  periodo: boolean;
  categoria: boolean;
  contraparte: boolean;
  tipoMovimentacao: boolean;
  status: boolean;
  tipoCategoria?: TipoMovimentacao;
  rotuloContraparte: string;
}

// Espelha FILTROS_APLICAVEIS do backend (reports.data.ts).
export const FILTROS_POR_TIPO: Record<TipoRelatorio, FiltrosAplicaveis> = {
  RECEITAS: { periodo: true, categoria: true, contraparte: true, tipoMovimentacao: false, status: false, tipoCategoria: 'RECEITA', rotuloContraparte: 'Cliente' },
  DESPESAS: { periodo: true, categoria: true, contraparte: true, tipoMovimentacao: false, status: false, tipoCategoria: 'DESPESA', rotuloContraparte: 'Fornecedor' },
  FLUXO_CAIXA: { periodo: true, categoria: false, contraparte: false, tipoMovimentacao: false, status: false, rotuloContraparte: '' },
  CONTAS_PAGAR: { periodo: true, categoria: true, contraparte: true, tipoMovimentacao: false, status: true, tipoCategoria: 'DESPESA', rotuloContraparte: 'Fornecedor' },
  CONTAS_RECEBER: { periodo: true, categoria: true, contraparte: true, tipoMovimentacao: false, status: true, tipoCategoria: 'RECEITA', rotuloContraparte: 'Cliente' },
  CATEGORIAS: { periodo: true, categoria: true, contraparte: true, tipoMovimentacao: true, status: false, rotuloContraparte: 'Cliente ou fornecedor' },
  COMPARATIVO_MENSAL: { periodo: true, categoria: true, contraparte: true, tipoMovimentacao: true, status: false, rotuloContraparte: 'Cliente ou fornecedor' },
  DRE: { periodo: true, categoria: false, contraparte: false, tipoMovimentacao: false, status: false, rotuloContraparte: '' },
  INADIMPLENCIA: { periodo: true, categoria: true, contraparte: true, tipoMovimentacao: false, status: false, tipoCategoria: 'RECEITA', rotuloContraparte: 'Cliente' },
  PROJECAO: { periodo: false, categoria: false, contraparte: false, tipoMovimentacao: false, status: false, rotuloContraparte: '' },
};

export type TipoColuna = 'texto' | 'moeda' | 'data' | 'inteiro' | 'percentual';
export type ValorCelula = string | number | null;

export interface ColunaRelatorio {
  chave: string;
  titulo: string;
  tipo: TipoColuna;
}

export interface LinhaRelatorio {
  valores: Record<string, ValorCelula>;
  estilo?: 'normal' | 'grupo' | 'subtotal' | 'total';
  nivel?: 0 | 1;
}

export interface SecaoRelatorio {
  titulo: string;
  colunas: ColunaRelatorio[];
  linhas: LinhaRelatorio[];
  total: Record<string, ValorCelula> | null;
}

export interface FiltroLegivel {
  rotulo: string;
  valor: string;
}

export interface RelatorioDados {
  tipo: TipoRelatorio;
  nome: string;
  titulo: string;
  periodo: { de: string; ate: string };
  filtros: FiltroLegivel[];
  resumo: Array<{ rotulo: string; valor: ValorCelula; tipo: TipoColuna }>;
  secoes: SecaoRelatorio[];
  notas: string[];
  hoje: string;
  geradoEm: string;
}

export interface Relatorio {
  id: number;
  titulo: string;
  tipo: TipoRelatorio;
  nome: string;
  formato: FormatoRelatorio;
  periodo: { de: string; ate: string };
  filtros: FiltroLegivel[];
  status: StatusRelatorio;
  motivoRejeicao: string | null;
  geradoPor: { id: number; nome: string };
  decididoPor: { id: number; nome: string } | null;
  decididoEm: string | null;
  criadoEm: string;
  podeDecidir: boolean;
  podeBaixar: boolean;
}

export interface ListaRelatorios {
  itens: Relatorio[];
  pagina: number;
  porPagina: number;
  total: number;
  totalPaginas: number;
}

// `type` (não interface) para ser aceito como query string em api.get.
export type FiltrosRelatorio = {
  tipo: TipoRelatorio;
  de?: string;
  ate?: string;
  categoriaId?: number;
  contraparte?: string;
  tipoMovimentacao?: TipoMovimentacao;
  status?: StatusContaFiltro;
};

export type FiltrosHistorico = { status?: StatusRelatorio; pagina?: number; porPagina?: number };

export const reportsApi = {
  dados: (filtros: FiltrosRelatorio, signal?: AbortSignal) =>
    api.get<RelatorioDados>('/reports/dados', { query: filtros, signal, timeoutMs: 30_000 }),
  listar: (filtros: FiltrosHistorico, signal?: AbortSignal) => api.get<ListaRelatorios>('/reports', { query: filtros, signal }),
  gerar: (filtros: FiltrosRelatorio, formato: FormatoRelatorio) =>
    api.post<Relatorio>('/reports', { ...filtros, formato }, { timeoutMs: 30_000 }),
  baixar: (r: Pick<Relatorio, 'id' | 'formato'>) =>
    baixarArquivo(`/reports/${r.id}/download`, `relatorio-${r.id}.${r.formato === 'PDF' ? 'pdf' : 'xlsx'}`),
  aprovar: (id: number) => api.post<Relatorio>(`/reports/${id}/aprovar`),
  rejeitar: (id: number, motivo: string) => api.post<Relatorio>(`/reports/${id}/rejeitar`, { motivo }),
};
