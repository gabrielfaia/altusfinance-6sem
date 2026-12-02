import PDFDocument from 'pdfkit';
import { formatarCelula, formatarData, formatarDataHora } from './reports.format';
import type { ColunaRelatorio, LinhaRelatorio, RelatorioDados, SecaoRelatorio, ValorCelula } from './reports.types';

export interface MetaArquivo {
  geradoPor: string;
  situacao: string;
  id: number;
}

type Doc = PDFKit.PDFDocument;

const COR_MARCA = '#127F68';
const COR_TEXTO = '#1F2937';
const COR_SUAVE = '#6B7280';
const COR_BORDA = '#D1D5DB';
const COR_FUNDO_CABECALHO = '#F3F4F6';
const COR_FUNDO_DESTAQUE = '#EEF6F3';

const MARGEM = 40;
const RODAPE = 28;
const PAD_X = 4;
const PAD_Y = 4;
const FONTE_TABELA = 8.5;

// Remove caracteres fora do Latin-1 (as fontes padrão do PDF não os desenham).
function seguro(texto: string): string {
  return texto
    .replace(/[−]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[^\u0000-ÿ–—•]/g, '');
}

function peso(c: ColunaRelatorio): number {
  switch (c.tipo) {
    case 'texto':
      return c.chave === 'descricao' ? 3.4 : 2.2;
    case 'moeda':
      return 1.6;
    case 'data':
      return 1.2;
    case 'percentual':
      return 1.1;
    default:
      return 1;
  }
}

function larguras(colunas: ColunaRelatorio[], total: number): number[] {
  const soma = colunas.reduce((s, c) => s + peso(c), 0);
  return colunas.map((c) => (peso(c) / soma) * total);
}

function alinhamento(c: ColunaRelatorio): 'left' | 'right' {
  return c.tipo === 'texto' ? 'left' : 'right';
}

function limiteInferior(doc: Doc): number {
  return doc.page.height - MARGEM - RODAPE;
}

function texto(valor: ValorCelula, coluna: ColunaRelatorio): string {
  return seguro(formatarCelula(valor, coluna.tipo));
}

function cabecalhoDocumento(doc: Doc, dados: RelatorioDados, meta: MetaArquivo): void {
  const largura = doc.page.width - MARGEM * 2;
  doc.font('Helvetica-Bold').fontSize(18).fillColor(COR_MARCA).text('Altus Finance', MARGEM, MARGEM, { width: largura });
  doc.moveDown(0.2);
  doc.font('Helvetica-Bold').fontSize(14).fillColor(COR_TEXTO).text(seguro(dados.titulo), { width: largura });
  doc.moveDown(0.4);

  doc.font('Helvetica').fontSize(9).fillColor(COR_SUAVE);
  const linhas = [
    `Relatório: ${dados.nome} (nº ${meta.id})`,
    ...dados.filtros.map((f) => `${f.rotulo}: ${f.valor}`),
    `Gerado em ${formatarDataHora(dados.geradoEm)} por ${meta.geradoPor}`,
    `Situação: ${meta.situacao}`,
  ];
  for (const l of linhas) doc.text(seguro(l), { width: largura });

  const y = doc.y + 6;
  doc.moveTo(MARGEM, y).lineTo(MARGEM + largura, y).lineWidth(1).strokeColor(COR_MARCA).stroke();
  doc.y = y + 10;
}

function resumo(doc: Doc, dados: RelatorioDados): void {
  if (dados.resumo.length === 0) return;
  const largura = doc.page.width - MARGEM * 2;
  const porLinha = Math.min(dados.resumo.length, doc.page.width > doc.page.height ? 5 : 3);
  const gap = 8;
  const w = (largura - gap * (porLinha - 1)) / porLinha;
  const h = 40;

  for (let i = 0; i < dados.resumo.length; i += porLinha) {
    if (doc.y + h > limiteInferior(doc)) doc.addPage();
    const y = doc.y;
    dados.resumo.slice(i, i + porLinha).forEach((item, j) => {
      const x = MARGEM + j * (w + gap);
      doc.rect(x, y, w, h).fillAndStroke(COR_FUNDO_CABECALHO, COR_BORDA);
      doc.font('Helvetica').fontSize(8).fillColor(COR_SUAVE).text(seguro(item.rotulo), x + 6, y + 6, { width: w - 12, lineBreak: false, ellipsis: true });
      doc
        .font('Helvetica-Bold')
        .fontSize(11)
        .fillColor(COR_TEXTO)
        .text(seguro(formatarCelula(item.valor, item.tipo)), x + 6, y + 20, { width: w - 12, lineBreak: false, ellipsis: true });
    });
    doc.y = y + h + gap;
  }
  doc.x = MARGEM;
  doc.y += 4;
}

function alturaLinha(doc: Doc, valores: string[], ws: number[], negrito: boolean): number {
  doc.font(negrito ? 'Helvetica-Bold' : 'Helvetica').fontSize(FONTE_TABELA);
  const alturas = valores.map((v, i) => doc.heightOfString(v || ' ', { width: (ws[i] ?? 20) - PAD_X * 2 }));
  return Math.max(...alturas, 10) + PAD_Y * 2;
}

function desenharLinha(
  doc: Doc,
  valores: string[],
  colunas: ColunaRelatorio[],
  ws: number[],
  y: number,
  h: number,
  opcoes: { negrito?: boolean; fundo?: string; recuo?: number; corTexto?: string },
): void {
  const largura = ws.reduce((s, w) => s + w, 0);
  if (opcoes.fundo) doc.rect(MARGEM, y, largura, h).fill(opcoes.fundo);
  doc.font(opcoes.negrito ? 'Helvetica-Bold' : 'Helvetica').fontSize(FONTE_TABELA).fillColor(opcoes.corTexto ?? COR_TEXTO);
  let x = MARGEM;
  valores.forEach((v, i) => {
    const w = ws[i] ?? 0;
    const coluna = colunas[i];
    const recuo = i === 0 ? (opcoes.recuo ?? 0) : 0;
    doc.text(v, x + PAD_X + recuo, y + PAD_Y, { width: w - PAD_X * 2 - recuo, align: coluna ? alinhamento(coluna) : 'left' });
    x += w;
  });
  doc.moveTo(MARGEM, y + h).lineTo(MARGEM + largura, y + h).lineWidth(0.5).strokeColor(COR_BORDA).stroke();
}

function tabela(doc: Doc, secao: SecaoRelatorio): void {
  const largura = doc.page.width - MARGEM * 2;
  const ws = larguras(secao.colunas, largura);
  const titulos = secao.colunas.map((c) => seguro(c.titulo));

  const cabecalho = () => {
    const h = alturaLinha(doc, titulos, ws, true);
    desenharLinha(doc, titulos, secao.colunas, ws, doc.y, h, { negrito: true, fundo: COR_FUNDO_CABECALHO, corTexto: COR_SUAVE });
    doc.y += h;
  };

  // Título da seção + cabeçalho + ao menos uma linha na mesma página
  if (doc.y + 60 > limiteInferior(doc)) doc.addPage();
  doc.font('Helvetica-Bold').fontSize(11).fillColor(COR_TEXTO).text(seguro(secao.titulo), MARGEM, doc.y, { width: largura });
  doc.y += 4;
  cabecalho();

  const linhas: Array<{ linha: LinhaRelatorio; total: boolean }> = secao.linhas.map((linha) => ({ linha, total: false }));
  if (secao.total) linhas.push({ linha: { valores: secao.total, estilo: 'total' }, total: true });

  if (secao.linhas.length === 0) {
    doc.font('Helvetica').fontSize(FONTE_TABELA).fillColor(COR_SUAVE).text('Nenhum registro no período.', MARGEM + PAD_X, doc.y + PAD_Y, { width: largura });
    doc.y += PAD_Y;
  }

  for (const { linha, total } of linhas) {
    if (total && secao.linhas.length === 0) break;
    const valores = secao.colunas.map((c) => (linha.valores[c.chave] === undefined ? '' : texto(linha.valores[c.chave] ?? null, c)));
    const estilo = linha.estilo ?? 'normal';
    const negrito = estilo !== 'normal';
    const h = alturaLinha(doc, valores, ws, negrito);
    if (doc.y + h > limiteInferior(doc)) {
      doc.addPage();
      doc.y = MARGEM;
      cabecalho();
    }
    desenharLinha(doc, valores, secao.colunas, ws, doc.y, h, {
      negrito,
      fundo: estilo === 'total' || estilo === 'subtotal' ? COR_FUNDO_DESTAQUE : undefined,
      recuo: linha.nivel === 1 ? 12 : 0,
      corTexto: linha.nivel === 1 ? COR_SUAVE : COR_TEXTO,
    });
    doc.y += h;
  }
  doc.x = MARGEM;
  doc.y += 14;
}

function notas(doc: Doc, dados: RelatorioDados): void {
  if (dados.notas.length === 0) return;
  const largura = doc.page.width - MARGEM * 2;
  if (doc.y + 40 > limiteInferior(doc)) doc.addPage();
  doc.font('Helvetica-Bold').fontSize(9).fillColor(COR_TEXTO).text('Notas', MARGEM, doc.y, { width: largura });
  doc.font('Helvetica').fontSize(8).fillColor(COR_SUAVE);
  for (const n of dados.notas) doc.text(seguro(`- ${n}`), { width: largura });
}

function rodapes(doc: Doc, dados: RelatorioDados): void {
  const { start, count } = doc.bufferedPageRange();
  for (let i = start; i < start + count; i += 1) {
    doc.switchToPage(i);
    // Escrever abaixo da margem inferior criaria uma página nova: zera a margem temporariamente.
    const margemInferior = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    const largura = doc.page.width - MARGEM * 2;
    const y = doc.page.height - MARGEM - 10;
    doc.moveTo(MARGEM, y - 6).lineTo(MARGEM + largura, y - 6).lineWidth(0.5).strokeColor(COR_BORDA).stroke();
    doc
      .font('Helvetica')
      .fontSize(8)
      .fillColor(COR_SUAVE)
      .text(seguro(`Altus Finance · ${dados.titulo} · ${formatarData(dados.periodo.de)} a ${formatarData(dados.periodo.ate)}`), MARGEM, y, {
        width: largura * 0.75,
        lineBreak: false,
        ellipsis: true,
      });
    doc.text(`Página ${i - start + 1} de ${count}`, MARGEM + largura * 0.75, y, { width: largura * 0.25, align: 'right', lineBreak: false });
    doc.page.margins.bottom = margemInferior;
  }
}

// Gerado em memória: uma falha vira erro JSON em vez de download truncado com status 200.
export function gerarPdf(dados: RelatorioDados, meta: MetaArquivo): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const partes: Buffer[] = [];
    try {
      const doc = montarPdf(dados, meta);
      doc.on('data', (parte: Buffer) => partes.push(parte));
      doc.on('end', () => resolve(Buffer.concat(partes)));
      doc.on('error', reject);
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

function montarPdf(dados: RelatorioDados, meta: MetaArquivo): Doc {
  const maxColunas = Math.max(0, ...dados.secoes.map((s) => s.colunas.length));
  const doc = new PDFDocument({
    size: 'A4',
    layout: maxColunas >= 7 ? 'landscape' : 'portrait',
    margins: { top: MARGEM, bottom: MARGEM + RODAPE, left: MARGEM, right: MARGEM },
    bufferPages: true,
    info: {
      Title: seguro(dados.titulo),
      Author: seguro(meta.geradoPor),
      Creator: 'Altus Finance',
    },
  });

  cabecalhoDocumento(doc, dados, meta);
  resumo(doc, dados);
  for (const secao of dados.secoes) tabela(doc, secao);
  notas(doc, dados);
  rodapes(doc, dados);
  return doc;
}
