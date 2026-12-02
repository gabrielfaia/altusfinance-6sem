import type { TipoRelatorio } from '@prisma/client';

// Moeda em string decimal ("1234.50"), nunca float; percentual com 1 casa (34.1 = 34,1%).
export type TipoColuna = 'texto' | 'moeda' | 'data' | 'inteiro' | 'percentual';
export type ValorCelula = string | number | null;

export interface ColunaRelatorio {
  chave: string;
  titulo: string;
  tipo: TipoColuna;
}

export type EstiloLinha = 'normal' | 'grupo' | 'subtotal' | 'total';

export interface LinhaRelatorio {
  valores: Record<string, ValorCelula>;
  estilo?: EstiloLinha;
  // 1 = linha detalhe recuada
  nivel?: 0 | 1;
}

export interface SecaoRelatorio {
  titulo: string;
  colunas: ColunaRelatorio[];
  linhas: LinhaRelatorio[];
  total: Record<string, ValorCelula> | null;
}

export interface ItemResumo {
  rotulo: string;
  valor: ValorCelula;
  tipo: TipoColuna;
}

export interface FiltroLegivel {
  rotulo: string;
  valor: string;
}

export interface ParametrosRelatorio {
  tipo: TipoRelatorio;
  de: string;
  ate: string;
  categoriaId?: number;
  contraparte?: string;
  tipoMovimentacao?: 'RECEITA' | 'DESPESA';
  status?: 'PENDENTE' | 'VENCIDO' | 'PAGO' | 'ABERTO';
}

export interface RelatorioDados {
  tipo: TipoRelatorio;
  nome: string;
  titulo: string;
  periodo: { de: string; ate: string };
  parametros: ParametrosRelatorio;
  filtros: FiltroLegivel[];
  resumo: ItemResumo[];
  secoes: SecaoRelatorio[];
  notas: string[];
  hoje: string;
  geradoEm: string;
}
