import { AcaoAuditoria, FormatoRelatorio, Prisma, StatusRelatorio, type TipoRelatorio } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { AppError } from '../../errors/AppError';
import { toIsoDate } from '../../lib/schemas';
import { temPermissao } from '../../config/permissions';
import type { AuthUser } from '../../types/express';
import { registrarAuditoria, type AuditContext } from '../audit/audit.service';
import { montarRelatorio } from './reports.data';
import { CONTENT_TYPE, NOME_RELATORIO, formatarDataHora, nomeArquivo } from './reports.format';
import { gerarPdf, type MetaArquivo } from './reports.pdf';
import { gerarXlsx } from './reports.xlsx';
import type { GerarRelatorioInput, ListarRelatoriosQuery } from './reports.schemas';
import type { FiltroLegivel, ParametrosRelatorio, RelatorioDados } from './reports.types';

const ENTIDADE = 'Report';

const reportSelect = {
  id: true,
  titulo: true,
  tipo: true,
  formato: true,
  periodoInicio: true,
  periodoFim: true,
  filtros: true,
  status: true,
  motivoRejeicao: true,
  geradoPorId: true,
  decididoEm: true,
  criadoEm: true,
  geradoPor: { select: { id: true, nome: true } },
  decididoPor: { select: { id: true, nome: true } },
} satisfies Prisma.ReportSelect;

type ReportResumo = Prisma.ReportGetPayload<{ select: typeof reportSelect }>;

export interface RelatorioDto {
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

export interface ListaRelatoriosDto {
  itens: RelatorioDto[];
  pagina: number;
  porPagina: number;
  total: number;
  totalPaginas: number;
}

interface FiltrosGravados {
  parametros: ParametrosRelatorio;
  legiveis: FiltroLegivel[];
}

function filtrosLegiveis(json: Prisma.JsonValue): FiltroLegivel[] {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return [];
  const legiveis = (json as Record<string, unknown>).legiveis;
  if (!Array.isArray(legiveis)) return [];
  return legiveis.filter(
    (f): f is FiltroLegivel => !!f && typeof f === 'object' && typeof (f as FiltroLegivel).rotulo === 'string' && typeof (f as FiltroLegivel).valor === 'string',
  );
}

function toDto(r: ReportResumo, usuario: AuthUser): RelatorioDto {
  const pendente = r.status === StatusRelatorio.AGUARDANDO_APROVACAO;
  return {
    id: r.id,
    titulo: r.titulo,
    tipo: r.tipo,
    nome: NOME_RELATORIO[r.tipo],
    formato: r.formato,
    periodo: { de: toIsoDate(r.periodoInicio), ate: toIsoDate(r.periodoFim) },
    filtros: filtrosLegiveis(r.filtros),
    status: r.status,
    motivoRejeicao: r.motivoRejeicao,
    geradoPor: r.geradoPor,
    decididoPor: r.decididoPor,
    decididoEm: r.decididoEm ? r.decididoEm.toISOString() : null,
    criadoEm: r.criadoEm.toISOString(),
    podeDecidir: pendente && r.geradoPorId !== usuario.id && temPermissao(usuario.perfil, 'relatorios:aprovar'),
    podeBaixar: r.status !== StatusRelatorio.REJEITADO,
  };
}

function snapshot(r: ReportResumo): Prisma.InputJsonObject {
  return {
    id: r.id,
    titulo: r.titulo,
    tipo: r.tipo,
    formato: r.formato,
    periodo: `${toIsoDate(r.periodoInicio)} a ${toIsoDate(r.periodoFim)}`,
    status: r.status,
    motivoRejeicao: r.motivoRejeicao,
    geradoPorId: r.geradoPorId,
    decididoPorId: r.decididoPor?.id ?? null,
    decididoEm: r.decididoEm ? r.decididoEm.toISOString() : null,
  };
}

function autorAuditoria(autor: AuthUser) {
  return { usuarioId: autor.id, usuarioEmail: autor.email };
}

const naoEncontrado = () => AppError.notFound('Relatório não encontrado.');

function data(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

export async function gerarRelatorio(input: GerarRelatorioInput, autor: AuthUser, ctx: AuditContext): Promise<RelatorioDto> {
  const { formato, ...filtros } = input;
  const dados = await montarRelatorio(filtros);
  const gravados: FiltrosGravados = { parametros: dados.parametros, legiveis: dados.filtros };

  return prisma.$transaction(async (tx) => {
    const criado = await tx.report.create({
      data: {
        titulo: dados.titulo.slice(0, 160),
        tipo: dados.tipo,
        formato,
        periodoInicio: data(dados.periodo.de),
        periodoFim: data(dados.periodo.ate),
        filtros: gravados as unknown as Prisma.InputJsonObject,
        dados: dados as unknown as Prisma.InputJsonObject,
        geradoPorId: autor.id,
      },
      select: reportSelect,
    });

    await registrarAuditoria(
      {
        acao: AcaoAuditoria.CRIACAO,
        entidade: ENTIDADE,
        entidadeId: criado.id,
        descricao: `Relatório #${criado.id} – ${criado.titulo}`,
        ...autorAuditoria(autor),
        dadosDepois: { ...snapshot(criado), filtros: dados.filtros.map((f) => `${f.rotulo}: ${f.valor}`) },
      },
      ctx,
      tx,
    );

    return toDto(criado, autor);
  });
}

export async function listarRelatorios(q: ListarRelatoriosQuery, usuario: AuthUser): Promise<ListaRelatoriosDto> {
  const where: Prisma.ReportWhereInput = {};
  if (q.status) where.status = q.status;
  if (q.tipo) where.tipo = q.tipo;

  const [itens, total] = await Promise.all([
    prisma.report.findMany({
      where,
      select: reportSelect,
      orderBy: [{ criadoEm: 'desc' }, { id: 'desc' }],
      skip: (q.pagina - 1) * q.porPagina,
      take: q.porPagina,
    }),
    prisma.report.count({ where }),
  ]);

  return {
    itens: itens.map((r) => toDto(r, usuario)),
    pagina: q.pagina,
    porPagina: q.porPagina,
    total,
    totalPaginas: Math.max(1, Math.ceil(total / q.porPagina)),
  };
}

export async function obterRelatorio(id: number, usuario: AuthUser): Promise<RelatorioDto> {
  const r = await prisma.report.findUnique({ where: { id }, select: reportSelect });
  if (!r) throw naoEncontrado();
  return toDto(r, usuario);
}

export interface ArquivoRelatorio {
  conteudo: Buffer;
  contentType: string;
  nomeArquivo: string;
}

function situacao(r: ReportResumo): string {
  switch (r.status) {
    case StatusRelatorio.APROVADO:
      return `Aprovado${r.decididoPor ? ` por ${r.decididoPor.nome}` : ''}${r.decididoEm ? ` em ${formatarDataHora(r.decididoEm)}` : ''}`;
    case StatusRelatorio.REJEITADO:
      return 'Rejeitado';
    default:
      return 'Aguardando aprovação';
  }
}

export async function exportarRelatorio(id: number, autor: AuthUser, ctx: AuditContext): Promise<ArquivoRelatorio> {
  const r = await prisma.report.findUnique({ where: { id }, select: { ...reportSelect, dados: true } });
  if (!r) throw naoEncontrado();
  if (r.status === StatusRelatorio.REJEITADO) {
    throw new AppError(409, 'REPORT_REJECTED', 'Relatório rejeitado não pode ser baixado. Gere um novo relatório com os ajustes.');
  }
  if (!r.dados || typeof r.dados !== 'object') {
    throw new AppError(409, 'REPORT_WITHOUT_DATA', 'Este relatório não tem dados gravados. Gere-o novamente.');
  }

  const dados = r.dados as unknown as RelatorioDados;
  const meta: MetaArquivo = { id: r.id, geradoPor: r.geradoPor.nome, situacao: situacao(r) };
  const conteudo = r.formato === FormatoRelatorio.PDF ? await gerarPdf(dados, meta) : await gerarXlsx(dados, meta);

  // Grava depois de gerar (uma falha na geração não deixa registro de exportação que não aconteceu).
  await registrarAuditoria(
    {
      acao: AcaoAuditoria.EXPORTACAO,
      entidade: ENTIDADE,
      entidadeId: r.id,
      descricao: `Relatório #${r.id} – ${r.titulo} (${r.formato === FormatoRelatorio.PDF ? 'PDF' : 'Excel'})`,
      ...autorAuditoria(autor),
      dadosDepois: { ...snapshot(r), bytes: conteudo.length },
    },
    ctx,
  );

  return {
    conteudo,
    contentType: CONTENT_TYPE[r.formato],
    nomeArquivo: nomeArquivo(r.tipo, toIsoDate(r.periodoInicio), toIsoDate(r.periodoFim), r.id, r.formato),
  };
}

export async function decidirRelatorio(
  id: number,
  decisao: 'APROVAR' | 'REJEITAR',
  autor: AuthUser,
  ctx: AuditContext,
  motivo?: string,
): Promise<RelatorioDto> {
  const aprovar = decisao === 'APROVAR';
  return prisma.$transaction(async (tx) => {
    const antes = await tx.report.findUnique({ where: { id }, select: reportSelect });
    if (!antes) throw naoEncontrado();
    if (antes.geradoPorId === autor.id) {
      throw new AppError(
        403,
        'SELF_APPROVAL_NOT_ALLOWED',
        `Você não pode ${aprovar ? 'aprovar' : 'rejeitar'} um relatório gerado por você. Peça a outro gestor ou administrador.`,
      );
    }
    const jaDecidido = () =>
      new AppError(
        409,
        'REPORT_ALREADY_DECIDED',
        'Este relatório já foi decidido e não pode mais ser alterado. Gere um novo relatório se precisar de outra versão.',
      );
    if (antes.status !== StatusRelatorio.AGUARDANDO_APROVACAO) throw jaDecidido();

    // Condição no status: duas decisões simultâneas não sobrescrevem uma à outra.
    const { count } = await tx.report.updateMany({
      where: { id, status: StatusRelatorio.AGUARDANDO_APROVACAO },
      data: {
        status: aprovar ? StatusRelatorio.APROVADO : StatusRelatorio.REJEITADO,
        motivoRejeicao: aprovar ? null : (motivo ?? null),
        decididoPorId: autor.id,
        decididoEm: new Date(),
      },
    });
    if (count === 0) throw jaDecidido();

    const depois = await tx.report.findUniqueOrThrow({ where: { id }, select: reportSelect });

    await registrarAuditoria(
      {
        acao: aprovar ? AcaoAuditoria.APROVACAO : AcaoAuditoria.REJEICAO,
        entidade: ENTIDADE,
        entidadeId: id,
        descricao: `Relatório #${id} – ${depois.titulo}`,
        ...autorAuditoria(autor),
        dadosAntes: snapshot(antes),
        dadosDepois: snapshot(depois),
      },
      ctx,
      tx,
    );

    return toDto(depois, autor);
  });
}
