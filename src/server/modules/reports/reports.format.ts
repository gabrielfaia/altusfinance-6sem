import { StatusConta, TipoRelatorio, type FormatoRelatorio } from '@prisma/client';
import { FUSO_NEGOCIO } from '../../lib/datas';
import type { TipoColuna, ValorCelula } from './reports.types';

export const NOME_RELATORIO: Record<TipoRelatorio, string> = {
  RECEITAS: 'Receitas',
  DESPESAS: 'Despesas',
  FLUXO_CAIXA: 'Fluxo de caixa',
  CONTAS_PAGAR: 'Contas a pagar',
  CONTAS_RECEBER: 'Contas a receber',
  CATEGORIAS: 'Categorias financeiras',
  COMPARATIVO_MENSAL: 'Comparativo mensal',
  DRE: 'DRE simplificado',
  INADIMPLENCIA: 'Inadimplência',
  PROJECAO: 'Projeção financeira',
};

export const ROTULO_STATUS_CONTA: Record<StatusConta, string> = {
  PENDENTE: 'Pendente',
  VENCIDO: 'Vencida',
  PAGO: 'Paga',
};

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

const moeda = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const inteiro = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
const percentualFmt = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const dataHora = new Intl.DateTimeFormat('pt-BR', {
  timeZone: FUSO_NEGOCIO,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

// Espaços especiais do Intl (NBSP, NNBSP) viram espaço comum (fontes padrão do PDF).
function espacos(texto: string): string {
  return texto.replace(/[  ]/g, ' ');
}

export function formatarMoeda(valor: string | number): string {
  const n = typeof valor === 'string' ? Number(valor) : valor;
  return espacos(moeda.format(Number.isFinite(n) ? n : 0));
}

export function formatarData(iso: string): string {
  const [ano, mes, dia] = iso.slice(0, 10).split('-');
  return ano && mes && dia ? `${dia}/${mes}/${ano}` : iso;
}

export function formatarDataHora(instante: Date | string): string {
  const d = typeof instante === 'string' ? new Date(instante) : instante;
  return espacos(dataHora.format(d)).replace(',', '');
}

export function formatarPercentual(valor: number): string {
  return `${percentualFmt.format(valor)}%`;
}

export function formatarCelula(valor: ValorCelula, tipo: TipoColuna): string {
  if (valor === null || valor === undefined || valor === '') return '–';
  switch (tipo) {
    case 'moeda':
      return formatarMoeda(valor);
    case 'data':
      return typeof valor === 'string' ? formatarData(valor) : String(valor);
    case 'inteiro':
      return typeof valor === 'number' ? inteiro.format(valor) : String(valor);
    case 'percentual':
      return typeof valor === 'number' ? formatarPercentual(valor) : String(valor);
    default:
      return espacos(String(valor));
  }
}

export function rotuloMes(iso: string): string {
  const indice = Number(iso.slice(5, 7)) - 1;
  return `${MESES[indice] ?? iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

function ultimoDia(ano: number, mes1: number): number {
  return new Date(Date.UTC(ano, mes1, 0)).getUTCDate();
}

export function rotuloPeriodo(de: string, ate: string): string {
  const [anoDe, mesDe, diaDe] = de.split('-').map(Number) as [number, number, number];
  const [anoAte, mesAte, diaAte] = ate.split('-').map(Number) as [number, number, number];
  const inicioDeMes = diaDe === 1;
  const fimDeMes = diaAte === ultimoDia(anoAte, mesAte);
  if (anoDe === anoAte && inicioDeMes && fimDeMes) {
    if (mesDe === mesAte) return rotuloMes(de);
    if (mesDe === 1 && mesAte === 12) return String(anoDe);
    if ((mesDe - 1) % 3 === 0 && mesAte === mesDe + 2) return `${(mesDe - 1) / 3 + 1}º trimestre ${anoDe}`;
  }
  return `${formatarData(de)} a ${formatarData(ate)}`;
}

export function slug(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export const EXTENSAO: Record<FormatoRelatorio, string> = { PDF: 'pdf', XLSX: 'xlsx' };

export const CONTENT_TYPE: Record<FormatoRelatorio, string> = {
  PDF: 'application/pdf',
  XLSX: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

export function nomeArquivo(tipo: TipoRelatorio, de: string, ate: string, id: number, formato: FormatoRelatorio): string {
  return `altus-${slug(NOME_RELATORIO[tipo])}-${de}-a-${ate}-r${id}.${EXTENSAO[formato]}`;
}
