import { AcaoAuditoria, type Perfil, type Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { AppError } from '../../errors/AppError';
import { permissoesDoPerfil, type Permissao } from '../../config/permissions';
import { registrarAuditoria, type AuditContext } from '../audit/audit.service';

// Fora da exportação, de propósito: credenciais/controles de segurança e snapshots da auditoria (dados de terceiros).

export const MAX_EVENTOS_EXPORTACAO = 5000;

export interface MeusDadosDto {
  geradoEm: string;
  titular: {
    id: number;
    nome: string;
    email: string;
    perfil: Perfil;
    ativo: boolean;
    mfaAtivo: boolean;
    trocarSenha: boolean;
    ultimoAcesso: string | null;
    criadoEm: string;
    atualizadoEm: string;
  };
  permissoes: Permissao[];
  registrosCriados: {
    transacoes: number;
    contas: number;
    metas: number;
    relatorios: number;
  };
  auditoria: {
    total: number;
    truncado: boolean;
    itens: Array<{
      id: number;
      criadoEm: string;
      acao: AcaoAuditoria;
      entidade: string;
      entidadeId: string | null;
      descricao: string | null;
      ip: string | null;
      userAgent: string | null;
    }>;
  };
  observacoes: string[];
}

export async function exportarMeusDados(userId: number, ctx: AuditContext): Promise<MeusDadosDto> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      nome: true,
      email: true,
      perfil: true,
      ativo: true,
      mfaAtivo: true,
      trocarSenha: true,
      ultimoAcesso: true,
      criadoEm: true,
      atualizadoEm: true,
    },
  });
  if (!user) throw AppError.unauthorized('Sessão expirada ou inválida. Faça login novamente.');

  // Eventos feitos por ele + tentativas de login com o e-mail dele (sem usuário associado).
  const whereAuditoria: Prisma.AuditLogWhereInput = {
    OR: [{ usuarioId: user.id }, { usuarioId: null, usuarioEmail: user.email }],
  };

  const [transacoes, contas, metas, relatorios, totalEventos, eventos] = await Promise.all([
    prisma.transaction.count({ where: { criadoPorId: user.id } }),
    prisma.account.count({ where: { criadoPorId: user.id } }),
    prisma.goal.count({ where: { criadoPorId: user.id } }),
    prisma.report.count({ where: { geradoPorId: user.id } }),
    prisma.auditLog.count({ where: whereAuditoria }),
    prisma.auditLog.findMany({
      where: whereAuditoria,
      select: { id: true, criadoEm: true, acao: true, entidade: true, entidadeId: true, descricao: true, ip: true, userAgent: true },
      orderBy: [{ criadoEm: 'desc' }, { id: 'desc' }],
      take: MAX_EVENTOS_EXPORTACAO,
    }),
  ]);

  await registrarAuditoria(
    {
      acao: AcaoAuditoria.EXPORTACAO,
      entidade: 'User',
      entidadeId: user.id,
      usuarioId: user.id,
      usuarioEmail: user.email,
      descricao: 'Exportação dos próprios dados pessoais (LGPD)',
    },
    ctx,
  );

  return {
    geradoEm: new Date().toISOString(),
    titular: {
      ...user,
      ultimoAcesso: user.ultimoAcesso ? user.ultimoAcesso.toISOString() : null,
      criadoEm: user.criadoEm.toISOString(),
      atualizadoEm: user.atualizadoEm.toISOString(),
    },
    permissoes: permissoesDoPerfil(user.perfil),
    registrosCriados: { transacoes, contas, metas, relatorios },
    auditoria: {
      total: totalEventos,
      truncado: totalEventos > eventos.length,
      itens: eventos.map((e) => ({ ...e, criadoEm: e.criadoEm.toISOString() })),
    },
    observacoes: [
      'Exportação feita pelo próprio titular (LGPD, art. 18, II e V).',
      'Não incluídos: credenciais e controles de segurança (hash da senha, segredo e códigos de recuperação do MFA, versão da sessão).',
      'Os registros financeiros (transações, contas, metas, relatórios) pertencem à empresa; aqui aparece apenas a quantidade criada por você.',
      'Para corrigir ou solicitar a anonimização dos seus dados, fale com o administrador do sistema (canal descrito na Política de Privacidade).',
    ],
  };
}
