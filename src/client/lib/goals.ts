import { CalendarClock, CircleCheck, CircleHelp, CircleX, TrendingUp, TriangleAlert, type LucideIcon } from 'lucide-react';
import { api } from './api';
import { formatarData, formatarMoeda } from './format';
import { formatarPercentual } from './dashboard';
import type { BadgeVariant } from '../components/ui';
import type { TipoMovimentacao } from '../types/domain';

export type TipoMeta = 'FATURAMENTO' | 'TETO_DESPESAS' | 'LUCRO' | 'MARGEM_LUCRO' | 'CRESCIMENTO_RECEITA' | 'INADIMPLENCIA' | 'OUTRO';
export type TipoMetaSuportado = Exclude<TipoMeta, 'OUTRO'>;
export type UnidadeMeta = 'MOEDA' | 'PERCENTUAL';
export type SentidoMeta = 'MAIOR_MELHOR' | 'MENOR_MELHOR';
export type SituacaoMeta = 'ATINGIDA' | 'NO_RITMO' | 'EM_RISCO' | 'NAO_ATINGIDA' | 'FUTURA' | 'SEM_DADOS';
export type FaseMeta = 'FUTURA' | 'ANDAMENTO' | 'ENCERRADA';
export type ModoProgresso = 'ATINGIMENTO' | 'CONSUMO';
export type TipoPeriodo = 'MENSAL' | 'TRIMESTRAL' | 'ANUAL' | 'PERSONALIZADO';
export type StatusLista = 'ATIVAS' | 'ARQUIVADAS' | 'TODAS';

export interface ComponenteMeta {
  rotulo: string;
  valor: string | null;
  unidade: UnidadeMeta;
}

export interface ProgressoMeta {
  fase: FaseMeta;
  referencia: string | null;
  diasDecorridos: number;
  dias: number;
  realizado: string | null;
  esperado: string | null;
  percentual: number | null;
  modo: ModoProgresso;
  situacao: SituacaoMeta;
  componentes: ComponenteMeta[];
  comparacao: { de: string; ate: string } | null;
}

export interface Meta {
  id: number;
  titulo: string;
  descricao: string | null;
  tipo: TipoMeta;
  unidade: UnidadeMeta;
  sentido: SentidoMeta;
  valorAlvo: string;
  categoria: { id: number; nome: string; tipo: TipoMovimentacao; ativa: boolean } | null;
  periodo: { de: string; ate: string; rotulo: string; tipo: TipoPeriodo };
  ativa: boolean;
  progresso: ProgressoMeta;
  criadoPor: { id: number; nome: string };
  criadoEm: string;
  atualizadoEm: string;
}

export interface ListaMetas {
  itens: Meta[];
  total: number;
  truncado: boolean;
  resumo: Record<SituacaoMeta, number>;
  hoje: string;
  atualizadoEm: string;
}

export interface Indicadores {
  mes: string;
  periodo: { de: string; ate: string };
  referencia: string;
  parcial: boolean;
  comparacao: { de: string; ate: string };
  receitas: { valor: string; quantidade: number };
  despesas: { valor: string; quantidade: number };
  resultado: string;
  anterior: { receitas: string; despesas: string };
  lucratividade: number | null;
  rentabilidade: { disponivel: false; valor: null; motivo: string };
  crescimentoReceita: number | null;
  variacaoDespesas: number | null;
  pontoEquilibrio: {
    valor: string | null;
    custosFixos: string;
    custosVariaveis: string;
    margemContribuicao: number | null;
    margemSeguranca: number | null;
  };
  ticketMedio: string | null;
  atualizadoEm: string;
}

// `type` (não interface) para ser aceito como query string em api.get.
export type FiltroMetas = { status?: StatusLista; tipo?: TipoMetaSuportado; situacao?: SituacaoMeta; fase?: FaseMeta; de?: string; ate?: string };

export type MetaPayload = {
  titulo: string;
  tipo: TipoMetaSuportado;
  valorAlvo: string;
  periodoInicio: string;
  periodoFim: string;
  categoriaId: number | null;
  descricao: string | null;
};

export const goalsApi = {
  listar: (filtro: FiltroMetas = {}, signal?: AbortSignal) => api.get<ListaMetas>('/goals', { query: filtro, signal }),
  obter: (id: number, signal?: AbortSignal) => api.get<Meta>(`/goals/${id}`, { signal }),
  criar: (dados: MetaPayload) => api.post<Meta>('/goals', dados),
  atualizar: (id: number, dados: MetaPayload) => api.put<Meta>(`/goals/${id}`, dados),
  arquivar: (id: number) => api.post<Meta>(`/goals/${id}/arquivar`),
  reativar: (id: number) => api.post<Meta>(`/goals/${id}/reativar`),
  indicadores: (mes: string, signal?: AbortSignal) => api.get<Indicadores>('/goals/indicadores', { query: { mes }, signal }),
};

export interface InfoTipo {
  label: string;
  sugestao: string;
  unidade: UnidadeMeta;
  sentido: SentidoMeta;
  categoria: TipoMovimentacao | null;
  maximoPercentual: number | null;
  ajuda: string;
}

// Espelha REGRAS_TIPO de src/server/modules/goals/goals.regras.ts.
export const INFO_TIPO: Record<TipoMetaSuportado, InfoTipo> = {
  FATURAMENTO: {
    label: 'Receita mínima (faturamento)',
    sugestao: 'Faturamento',
    unidade: 'MOEDA',
    sentido: 'MAIOR_MELHOR',
    categoria: 'RECEITA',
    maximoPercentual: null,
    ajuda: 'Soma das receitas do período (total ou de uma categoria). A meta é ficar acima do valor.',
  },
  TETO_DESPESAS: {
    label: 'Teto de despesas',
    sugestao: 'Teto de despesas',
    unidade: 'MOEDA',
    sentido: 'MENOR_MELHOR',
    categoria: 'DESPESA',
    maximoPercentual: null,
    ajuda: 'Soma das despesas do período (total ou de uma categoria). A meta é ficar abaixo do teto.',
  },
  LUCRO: {
    label: 'Lucro mínimo',
    sugestao: 'Lucro',
    unidade: 'MOEDA',
    sentido: 'MAIOR_MELHOR',
    categoria: null,
    maximoPercentual: null,
    ajuda: 'Receitas − despesas do período. A meta é ficar acima do valor.',
  },
  MARGEM_LUCRO: {
    label: 'Margem de lucro mínima',
    sugestao: 'Margem de lucro',
    unidade: 'PERCENTUAL',
    sentido: 'MAIOR_MELHOR',
    categoria: null,
    maximoPercentual: 100,
    ajuda: 'Lucro ÷ receitas do período (a mesma margem do Dashboard). A meta é ficar acima do percentual.',
  },
  CRESCIMENTO_RECEITA: {
    label: 'Crescimento da receita',
    sugestao: 'Crescimento da receita',
    unidade: 'PERCENTUAL',
    sentido: 'MAIOR_MELHOR',
    categoria: null,
    maximoPercentual: 1000,
    ajuda: 'Receitas do período comparadas às do período anterior de mesma duração (em andamento: o mesmo trecho).',
  },
  INADIMPLENCIA: {
    label: 'Limite de inadimplência',
    sugestao: 'Reduzir inadimplência',
    unidade: 'PERCENTUAL',
    sentido: 'MENOR_MELHOR',
    categoria: null,
    maximoPercentual: 100,
    ajuda: 'Contas a receber vencidas e não recebidas ÷ total a receber já vencido no período (mesma taxa do relatório). A meta é ficar abaixo.',
  },
};

export const TIPOS_META: TipoMetaSuportado[] = ['FATURAMENTO', 'TETO_DESPESAS', 'LUCRO', 'MARGEM_LUCRO', 'CRESCIMENTO_RECEITA', 'INADIMPLENCIA'];

export function isTipoSuportado(tipo: TipoMeta): tipo is TipoMetaSuportado {
  return tipo !== 'OUTRO';
}

export const SITUACAO_INFO: Record<SituacaoMeta, { label: string; variante: BadgeVariant; icone: LucideIcon; descricao: string }> = {
  ATINGIDA: { label: 'Atingida', variante: 'success', icone: CircleCheck, descricao: 'O alvo foi cumprido.' },
  NO_RITMO: { label: 'No ritmo', variante: 'success', icone: TrendingUp, descricao: 'No ritmo para cumprir o alvo até o fim do período.' },
  EM_RISCO: { label: 'Em risco', variante: 'danger', icone: TriangleAlert, descricao: 'Abaixo do ritmo necessário para cumprir o alvo.' },
  NAO_ATINGIDA: { label: 'Não atingida', variante: 'danger', icone: CircleX, descricao: 'O alvo não foi cumprido.' },
  FUTURA: { label: 'Futura', variante: 'neutral', icone: CalendarClock, descricao: 'O período ainda não começou.' },
  SEM_DADOS: { label: 'Sem dados', variante: 'neutral', icone: CircleHelp, descricao: 'Ainda não há dados para calcular o indicador.' },
};

export const SITUACOES: SituacaoMeta[] = ['EM_RISCO', 'NAO_ATINGIDA', 'NO_RITMO', 'ATINGIDA', 'SEM_DADOS', 'FUTURA'];

export const PRIORIDADE_SITUACAO: Record<SituacaoMeta, number> = {
  EM_RISCO: 0,
  NAO_ATINGIDA: 1,
  SEM_DADOS: 2,
  NO_RITMO: 3,
  ATINGIDA: 4,
  FUTURA: 5,
};

export function tomBarra(s: SituacaoMeta): 'ok' | 'risco' | 'neutro' {
  if (s === 'ATINGIDA' || s === 'NO_RITMO') return 'ok';
  if (s === 'EM_RISCO' || s === 'NAO_ATINGIDA') return 'risco';
  return 'neutro';
}

const percentualAlvo = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });

export function formatarValorMeta(valor: string | null, unidade: UnidadeMeta): string {
  if (valor === null) return '–';
  return unidade === 'MOEDA' ? formatarMoeda(valor) : formatarPercentual(Number(valor));
}

export function descreverAlvo(m: Pick<Meta, 'valorAlvo' | 'unidade' | 'sentido'>): string {
  const valor = m.unidade === 'MOEDA' ? formatarMoeda(m.valorAlvo) : `${percentualAlvo.format(Number(m.valorAlvo))}%`;
  if (m.sentido === 'MAIOR_MELHOR') return `meta: ${valor}`;
  return m.unidade === 'MOEDA' ? `meta: até ${valor}` : `meta: abaixo de ${valor}`;
}

export function descreverPercentual(p: ProgressoMeta): string | null {
  if (p.percentual === null) return null;
  const n = Math.round(p.percentual);
  return p.modo === 'CONSUMO' ? `${n}% do teto usado` : `${n}% atingido`;
}

export function explicarProgresso(m: Meta): string {
  const p = m.progresso;
  if (p.fase === 'FUTURA') return `Começa em ${formatarData(m.periodo.de)}.`;
  if (p.situacao === 'SEM_DADOS') {
    switch (m.tipo) {
      case 'MARGEM_LUCRO':
        return 'Sem receitas no período: a margem ainda não pode ser calculada.';
      case 'CRESCIMENTO_RECEITA':
        return 'O período anterior não teve receitas: não há base para comparar.';
      case 'INADIMPLENCIA':
        return 'Nenhum título a receber deste período venceu até hoje.';
      default:
        return SITUACAO_INFO.SEM_DADOS.descricao;
    }
  }
  const partes: string[] = [];
  if (p.fase === 'ENCERRADA') partes.push('Período encerrado');
  else partes.push(`${p.diasDecorridos} de ${p.dias} dias decorridos`);
  if (p.esperado !== null) {
    partes.push(`${m.sentido === 'MAIOR_MELHOR' ? 'esperado até hoje' : 'limite até hoje'}: ${formatarMoeda(p.esperado)}`);
  }
  if (p.comparacao) partes.push(`vs. ${formatarData(p.comparacao.de)} a ${formatarData(p.comparacao.ate)}`);
  return `${partes.join(' · ')}.`;
}
