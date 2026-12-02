import { Workbook, type Cell, type Worksheet } from 'exceljs';
import { formatarCelula, formatarDataHora } from './reports.format';
import type { MetaArquivo } from './reports.pdf';
import type { ColunaRelatorio, ItemResumo, RelatorioDados, SecaoRelatorio, TipoColuna, ValorCelula } from './reports.types';

const FORMATO: Record<Exclude<TipoColuna, 'texto'>, string> = {
  moeda: '"R$" #,##0.00;[Red]-"R$" #,##0.00',
  inteiro: '#,##0',
  percentual: '0.0%',
  data: 'dd/mm/yyyy',
};

const COR_MARCA = 'FF127F68';
const FUNDO_CABECALHO = 'FFF3F4F6';
const FUNDO_DESTAQUE = 'FFEEF6F3';

function valorCelula(valor: ValorCelula, tipo: TipoColuna): string | number | Date | null {
  if (valor === null || valor === undefined || valor === '') return null;
  switch (tipo) {
    case 'moeda':
    case 'inteiro': {
      const n = typeof valor === 'number' ? valor : Number(valor);
      return Number.isFinite(n) ? n : null;
    }
    case 'percentual': {
      const n = typeof valor === 'number' ? valor : Number(valor);
      // Arredonda para evitar ruído de ponto flutuante (68.3 / 100 = 0.6829999999999999).
      return Number.isFinite(n) ? Math.round(n * 10) / 1000 : null;
    }
    case 'data':
      // 00:00 UTC: o exceljs converte datas pelo UTC, então o dia não muda
      return typeof valor === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(valor) ? new Date(`${valor}T00:00:00.000Z`) : String(valor);
    default:
      return String(valor);
  }
}

function preencher(cell: Cell, valor: ValorCelula, tipo: TipoColuna): void {
  cell.value = valorCelula(valor, tipo);
  if (tipo !== 'texto') {
    cell.numFmt = FORMATO[tipo];
    cell.alignment = { horizontal: 'right', vertical: 'top' };
  } else {
    cell.alignment = { vertical: 'top', wrapText: false };
  }
}

function nomeAba(titulo: string, usados: Set<string>): string {
  const base = titulo.replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 31) || 'Dados';
  let nome = base;
  let n = 2;
  while (usados.has(nome.toLowerCase())) {
    const sufixo = ` (${n})`;
    nome = `${base.slice(0, 31 - sufixo.length)}${sufixo}`;
    n += 1;
  }
  usados.add(nome.toLowerCase());
  return nome;
}

function cabecalho(ws: Worksheet, dados: RelatorioDados, meta: MetaArquivo): number {
  const linhas: Array<{ texto: string; tamanho: number; negrito: boolean; cor?: string }> = [
    { texto: 'Altus Finance', tamanho: 14, negrito: true, cor: COR_MARCA },
    { texto: dados.titulo, tamanho: 12, negrito: true },
    { texto: dados.filtros.map((f) => `${f.rotulo}: ${f.valor}`).join(' | '), tamanho: 10, negrito: false },
    {
      texto: `Gerado em ${formatarDataHora(dados.geradoEm)} por ${meta.geradoPor} | Relatório nº ${meta.id} | Situação: ${meta.situacao}`,
      tamanho: 10,
      negrito: false,
    },
  ];
  linhas.forEach((l, i) => {
    const row = ws.getRow(i + 1);
    const cell = row.getCell(1);
    cell.value = l.texto;
    cell.font = { size: l.tamanho, bold: l.negrito, ...(l.cor ? { color: { argb: l.cor } } : {}) };
    // Sem mesclar: o texto transborda para as células vazias e a planilha continua fácil de filtrar.
  });
  return linhas.length + 2;
}

function larguraTexto(valor: ValorCelula, tipo: TipoColuna): number {
  return formatarCelula(valor, tipo).length;
}

function abaResumo(wb: Workbook, dados: RelatorioDados, meta: MetaArquivo, usados: Set<string>): void {
  const ws = wb.addWorksheet(nomeAba('Resumo', usados));
  let linha = cabecalho(ws, dados, meta);

  const titulo = ws.getRow(linha);
  titulo.getCell(1).value = 'Indicador';
  titulo.getCell(2).value = 'Valor';
  titulo.font = { bold: true };
  [1, 2].forEach((c) => {
    titulo.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FUNDO_CABECALHO } };
  });
  ws.views = [{ state: 'frozen', ySplit: linha, xSplit: 0 }];
  linha += 1;

  const itens: ItemResumo[] = dados.resumo;
  for (const item of itens) {
    const row = ws.getRow(linha);
    row.getCell(1).value = item.rotulo;
    preencher(row.getCell(2), item.valor, item.tipo);
    linha += 1;
  }

  linha += 1;
  ws.getRow(linha).getCell(1).value = 'Filtros aplicados';
  ws.getRow(linha).font = { bold: true };
  linha += 1;
  for (const f of dados.filtros) {
    const row = ws.getRow(linha);
    row.getCell(1).value = f.rotulo;
    row.getCell(2).value = f.valor;
    linha += 1;
  }

  if (dados.notas.length > 0) {
    linha += 1;
    ws.getRow(linha).getCell(1).value = 'Notas';
    ws.getRow(linha).font = { bold: true };
    linha += 1;
    for (const n of dados.notas) {
      ws.getRow(linha).getCell(1).value = n;
      linha += 1;
    }
  }

  const largura1 = Math.max(18, ...itens.map((i) => i.rotulo.length), ...dados.filtros.map((f) => f.rotulo.length));
  const largura2 = Math.max(18, ...itens.map((i) => larguraTexto(i.valor, i.tipo)), ...dados.filtros.map((f) => f.valor.length));
  ws.getColumn(1).width = Math.min(largura1 + 2, 50);
  ws.getColumn(2).width = Math.min(largura2 + 2, 70);
}

function abaSecao(wb: Workbook, dados: RelatorioDados, meta: MetaArquivo, secao: SecaoRelatorio, usados: Set<string>): void {
  const ws = wb.addWorksheet(nomeAba(secao.titulo, usados));
  const colunas: ColunaRelatorio[] = secao.colunas;
  let linha = cabecalho(ws, dados, meta);

  const titulos = ws.getRow(linha);
  colunas.forEach((c, i) => {
    const cell = titulos.getCell(i + 1);
    cell.value = c.titulo;
    cell.font = { bold: true };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FUNDO_CABECALHO } };
    cell.alignment = { horizontal: c.tipo === 'texto' ? 'left' : 'right', vertical: 'middle', wrapText: true };
    cell.border = { bottom: { style: 'thin', color: { argb: 'FFD1D5DB' } } };
  });
  ws.views = [{ state: 'frozen', ySplit: linha, xSplit: 0 }];
  ws.autoFilter = { from: { row: linha, column: 1 }, to: { row: linha, column: colunas.length } };
  linha += 1;

  const larguras = colunas.map((c) => c.titulo.length);

  for (const l of secao.linhas) {
    const row = ws.getRow(linha);
    const estilo = l.estilo ?? 'normal';
    colunas.forEach((c, i) => {
      const valor = l.valores[c.chave] ?? null;
      const cell = row.getCell(i + 1);
      preencher(cell, valor, c.tipo);
      if (i === 0 && l.nivel === 1) cell.alignment = { ...cell.alignment, indent: 2 };
      if (estilo !== 'normal') cell.font = { bold: true };
      if (estilo === 'subtotal' || estilo === 'total') {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FUNDO_DESTAQUE } };
      }
      larguras[i] = Math.max(larguras[i] ?? 0, larguraTexto(valor, c.tipo) + (l.nivel === 1 && i === 0 ? 4 : 0));
    });
    linha += 1;
  }

  if (secao.total && secao.linhas.length > 0) {
    const row = ws.getRow(linha);
    colunas.forEach((c, i) => {
      const valor = secao.total?.[c.chave] ?? null;
      const cell = row.getCell(i + 1);
      preencher(cell, valor, c.tipo);
      cell.font = { bold: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FUNDO_DESTAQUE } };
      cell.border = { top: { style: 'thin', color: { argb: 'FF6B7280' } } };
      larguras[i] = Math.max(larguras[i] ?? 0, larguraTexto(valor, c.tipo));
    });
    linha += 1;
  } else if (secao.linhas.length === 0) {
    ws.getRow(linha).getCell(1).value = 'Nenhum registro no período.';
  }

  colunas.forEach((c, i) => {
    const minimo = c.tipo === 'texto' ? 12 : c.tipo === 'data' ? 12 : 14;
    ws.getColumn(i + 1).width = Math.min(Math.max(minimo, (larguras[i] ?? 0) + 2), 60);
  });
}

// Gerado em memória: uma falha vira erro JSON em vez de arquivo truncado com status 200.
export async function gerarXlsx(dados: RelatorioDados, meta: MetaArquivo): Promise<Buffer> {
  const wb = new Workbook();
  wb.creator = 'Altus Finance';
  wb.title = dados.titulo;
  wb.created = new Date(dados.geradoEm);

  const usados = new Set<string>();
  abaResumo(wb, dados, meta, usados);
  for (const secao of dados.secoes) abaSecao(wb, dados, meta, secao, usados);

  // Em Node o exceljs devolve um Buffer; o tipo declarado é um ArrayBuffer "genérico".
  const conteudo = await wb.xlsx.writeBuffer();
  return Buffer.from(conteudo as ArrayBuffer);
}
