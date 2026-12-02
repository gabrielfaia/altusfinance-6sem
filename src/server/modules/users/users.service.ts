import { randomBytes } from 'node:crypto';
import { AcaoAuditoria, Perfil, Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { AppError } from '../../errors/AppError';
import { gerarSenhaTemporaria, hashSenha } from '../../lib/senha';
import { filtroBuscaNormalizada } from '../../lib/busca';
import type { AuthUser } from '../../types/express';
import { registrarAuditoria, type AuditContext } from '../audit/audit.service';
import type { AtualizarUsuarioInput, CriarUsuarioInput, ListarUsuariosQuery } from './users.schemas';

const ENTIDADE = 'User';

// Seleção explícita: senhaHash, mfaSecret, mfaUltimoPasso, sessaoVersao e códigos de recuperação nunca são lidos aqui.

const usuarioSelect = {
  id: true,
  nome: true,
  email: true,
  perfil: true,
  ativo: true,
  mfaAtivo: true,
  trocarSenha: true,
  tentativasFalhas: true,
  bloqueadoAte: true,
  ultimoAcesso: true,
  anonimizadoEm: true,
  criadoEm: true,
  atualizadoEm: true,
} satisfies Prisma.UserSelect;

type UsuarioRow = Prisma.UserGetPayload<{ select: typeof usuarioSelect }>;

export interface UsuarioDto {
  id: number;
  nome: string;
  email: string;
  perfil: Perfil;
  ativo: boolean;
  mfaAtivo: boolean;
  trocarSenha: boolean;
  bloqueado: boolean;
  bloqueadoAte: string | null;
  tentativasFalhas: number;
  ultimoAcesso: string | null;
  anonimizado: boolean;
  anonimizadoEm: string | null;
  criadoEm: string;
  atualizadoEm: string;
}

function estaBloqueado(u: Pick<UsuarioRow, 'bloqueadoAte'>): boolean {
  return u.bloqueadoAte !== null && u.bloqueadoAte.getTime() > Date.now();
}

function toDto(u: UsuarioRow): UsuarioDto {
  const bloqueado = estaBloqueado(u);
  return {
    id: u.id,
    nome: u.nome,
    email: u.email,
    perfil: u.perfil,
    ativo: u.ativo,
    mfaAtivo: u.mfaAtivo,
    trocarSenha: u.trocarSenha,
    bloqueado,
    bloqueadoAte: bloqueado && u.bloqueadoAte ? u.bloqueadoAte.toISOString() : null,
    tentativasFalhas: u.tentativasFalhas,
    ultimoAcesso: u.ultimoAcesso ? u.ultimoAcesso.toISOString() : null,
    anonimizado: u.anonimizadoEm !== null,
    anonimizadoEm: u.anonimizadoEm ? u.anonimizadoEm.toISOString() : null,
    criadoEm: u.criadoEm.toISOString(),
    atualizadoEm: u.atualizadoEm.toISOString(),
  };
}

function snapshot(u: UsuarioRow): Prisma.InputJsonObject {
  return {
    id: u.id,
    nome: u.nome,
    email: u.email,
    perfil: u.perfil,
    ativo: u.ativo,
    mfaAtivo: u.mfaAtivo,
    trocarSenha: u.trocarSenha,
    tentativasFalhas: u.tentativasFalhas,
    bloqueadoAte: u.bloqueadoAte ? u.bloqueadoAte.toISOString() : null,
  };
}

function autorAuditoria(autor: AuthUser) {
  return { usuarioId: autor.id, usuarioEmail: autor.email };
}

const naoEncontrado = () => AppError.notFound('Usuário não encontrado.');

const emailEmUso = () =>
  new AppError(409, 'EMAIL_IN_USE', 'Já existe um usuário com este e-mail.', [
    { campo: 'email', mensagem: 'Já existe um usuário com este e-mail.' },
  ]);

const acaoNoProprioUsuario = (mensagem: string) => new AppError(409, 'SELF_ACTION_NOT_ALLOWED', mensagem);

const ultimoAdmin = () =>
  new AppError(
    409,
    'LAST_ADMIN',
    'O sistema precisa ter ao menos um Administrador ativo. Cadastre ou promova outro administrador antes desta alteração.',
  );

const usuarioAnonimizado = () =>
  new AppError(409, 'USER_ANONYMIZED', 'Este usuário foi anonimizado (LGPD) e não pode mais ser alterado.');

async function carregar(tx: Prisma.TransactionClient, id: number): Promise<UsuarioRow> {
  const u = await tx.user.findUnique({ where: { id }, select: usuarioSelect });
  if (!u) throw naoEncontrado();
  return u;
}

// FOR UPDATE: uma edição/reativação simultânea à anonimização espera por ela.
async function carregarAlteravel(tx: Prisma.TransactionClient, id: number): Promise<UsuarioRow> {
  await tx.$queryRaw<Array<{ id: number }>>`SELECT "id" FROM "usuarios" WHERE "id" = ${id} FOR UPDATE`;
  const u = await carregar(tx, id);
  if (u.anonimizadoEm) throw usuarioAnonimizado();
  return u;
}

async function garantirEmailLivre(tx: Prisma.TransactionClient, email: string, ignorarId?: number): Promise<void> {
  const existente = await tx.user.findUnique({ where: { email }, select: { id: true } });
  if (existente && existente.id !== ignorarId) throw emailEmUso();
}

// FOR UPDATE nos administradores ativos: duas remoções simultâneas não conseguem zerar os administradores.
async function garantirOutroAdminAtivo(tx: Prisma.TransactionClient, alvoId: number): Promise<void> {
  const admins = await tx.$queryRaw<Array<{ id: number }>>`
    SELECT "id" FROM "usuarios" WHERE "perfil" = 'ADMIN' AND "ativo" = true FOR UPDATE`;
  if (!admins.some((a) => a.id !== alvoId)) throw ultimoAdmin();
}

export interface ListaUsuariosDto {
  itens: UsuarioDto[];
  pagina: number;
  porPagina: number;
  total: number;
  totalPaginas: number;
}

export async function listarUsuarios(q: ListarUsuariosQuery): Promise<ListaUsuariosDto> {
  const where: Prisma.UserWhereInput = {};
  if (q.perfil) where.perfil = q.perfil;
  if (q.status) where.ativo = q.status === 'ativo';
  if (q.busca) {
    where.OR = [
      { nome: { contains: q.busca, mode: 'insensitive' } },
      { email: { contains: q.busca, mode: 'insensitive' } },
      filtroBuscaNormalizada(q.busca),
    ];
  }

  const [itens, total] = await Promise.all([
    prisma.user.findMany({
      where,
      select: usuarioSelect,
      orderBy: [{ ativo: 'desc' }, { perfil: 'asc' }, { nome: 'asc' }, { id: 'asc' }],
      skip: (q.pagina - 1) * q.porPagina,
      take: q.porPagina,
    }),
    prisma.user.count({ where }),
  ]);

  return {
    itens: itens.map(toDto),
    pagina: q.pagina,
    porPagina: q.porPagina,
    total,
    totalPaginas: Math.max(1, Math.ceil(total / q.porPagina)),
  };
}

export async function obterUsuario(id: number): Promise<UsuarioDto> {
  return toDto(await carregar(prisma, id));
}

export interface UsuarioComSenhaDto {
  usuario: UsuarioDto;
  senhaTemporaria: string;
}

export async function criarUsuario(input: CriarUsuarioInput, autor: AuthUser, ctx: AuditContext): Promise<UsuarioComSenhaDto> {
  const senhaTemporaria = gerarSenhaTemporaria();
  const senhaHash = await hashSenha(senhaTemporaria); // fora da transação (bcrypt é lento)

  return prisma.$transaction(async (tx) => {
    await garantirEmailLivre(tx, input.email);
    const criado = await tx.user.create({
      data: { nome: input.nome, email: input.email, perfil: input.perfil, senhaHash, trocarSenha: true },
      select: usuarioSelect,
    });
    await registrarAuditoria(
      {
        acao: AcaoAuditoria.CRIACAO,
        entidade: ENTIDADE,
        entidadeId: criado.id,
        descricao: criado.nome,
        ...autorAuditoria(autor),
        dadosDepois: snapshot(criado),
      },
      ctx,
      tx,
    );
    return { usuario: toDto(criado), senhaTemporaria };
  });
}

export async function atualizarUsuario(
  id: number,
  input: AtualizarUsuarioInput,
  autor: AuthUser,
  ctx: AuditContext,
): Promise<UsuarioDto> {
  return prisma.$transaction(async (tx) => {
    // Sem FOR UPDATE aqui: travar o alvo antes poderia inverter a ordem dos locks.
    const antes = await carregar(tx, id);
    if (antes.anonimizadoEm) throw usuarioAnonimizado();
    const mudouPerfil = input.perfil !== antes.perfil;

    if (mudouPerfil && id === autor.id) {
      throw acaoNoProprioUsuario('Você não pode alterar o seu próprio perfil. Peça a outro administrador.');
    }
    if (mudouPerfil && antes.perfil === Perfil.ADMIN && antes.ativo) await garantirOutroAdminAtivo(tx, id);
    if (input.email !== antes.email) await garantirEmailLivre(tx, input.email, id);

    if (!mudouPerfil && input.nome === antes.nome && input.email === antes.email) return toDto(antes);

    const depois = await tx.user.update({
      where: { id },
      data: {
        nome: input.nome,
        email: input.email,
        perfil: input.perfil,
        // Troca de perfil derruba as sessões (se promovido a ADMIN, passa pelo MFA).
        ...(mudouPerfil ? { sessaoVersao: { increment: 1 } } : {}),
      },
      select: usuarioSelect,
    });

    await registrarAuditoria(
      {
        acao: mudouPerfil ? AcaoAuditoria.ALTERACAO_PERFIL : AcaoAuditoria.EDICAO,
        entidade: ENTIDADE,
        entidadeId: id,
        descricao: depois.nome,
        ...autorAuditoria(autor),
        dadosAntes: snapshot(antes),
        dadosDepois: snapshot(depois),
      },
      ctx,
      tx,
    );
    return toDto(depois);
  });
}

export async function desativarUsuario(id: number, autor: AuthUser, ctx: AuditContext): Promise<UsuarioDto> {
  if (id === autor.id) throw acaoNoProprioUsuario('Você não pode desativar a sua própria conta.');

  return prisma.$transaction(async (tx) => {
    const antes = await carregar(tx, id);
    if (!antes.ativo) return toDto(antes);
    if (antes.perfil === Perfil.ADMIN) await garantirOutroAdminAtivo(tx, id);

    const depois = await tx.user.update({
      where: { id },
      data: { ativo: false, sessaoVersao: { increment: 1 } },
      select: usuarioSelect,
    });
    await registrarAuditoria(
      {
        acao: AcaoAuditoria.DESATIVACAO,
        entidade: ENTIDADE,
        entidadeId: id,
        descricao: depois.nome,
        ...autorAuditoria(autor),
        dadosAntes: snapshot(antes),
        dadosDepois: snapshot(depois),
      },
      ctx,
      tx,
    );
    return toDto(depois);
  });
}

export async function reativarUsuario(id: number, autor: AuthUser, ctx: AuditContext): Promise<UsuarioDto> {
  return prisma.$transaction(async (tx) => {
    const antes = await carregarAlteravel(tx, id);
    if (antes.ativo) return toDto(antes);

    const depois = await tx.user.update({ where: { id }, data: { ativo: true }, select: usuarioSelect });
    await registrarAuditoria(
      {
        acao: AcaoAuditoria.REATIVACAO,
        entidade: ENTIDADE,
        entidadeId: id,
        descricao: depois.nome,
        ...autorAuditoria(autor),
        dadosAntes: snapshot(antes),
        dadosDepois: snapshot(depois),
      },
      ctx,
      tx,
    );
    return toDto(depois);
  });
}

export async function redefinirSenha(id: number, autor: AuthUser, ctx: AuditContext): Promise<UsuarioComSenhaDto> {
  if (id === autor.id) {
    throw acaoNoProprioUsuario('Para trocar a sua própria senha, use “Alterar senha” no menu do seu usuário.');
  }
  const senhaTemporaria = gerarSenhaTemporaria();
  const senhaHash = await hashSenha(senhaTemporaria);

  return prisma.$transaction(async (tx) => {
    const antes = await carregarAlteravel(tx, id);
    const depois = await tx.user.update({
      where: { id },
      data: {
        senhaHash,
        trocarSenha: true,
        tentativasFalhas: 0,
        bloqueadoAte: null,
        sessaoVersao: { increment: 1 },
      },
      select: usuarioSelect,
    });
    await registrarAuditoria(
      {
        acao: AcaoAuditoria.SENHA_REDEFINIDA,
        entidade: ENTIDADE,
        entidadeId: id,
        descricao: depois.nome,
        ...autorAuditoria(autor),
        dadosAntes: snapshot(antes),
        dadosDepois: snapshot(depois),
      },
      ctx,
      tx,
    );
    return { usuario: toDto(depois), senhaTemporaria };
  });
}

export async function desbloquearUsuario(id: number, autor: AuthUser, ctx: AuditContext): Promise<UsuarioDto> {
  return prisma.$transaction(async (tx) => {
    const antes = await carregarAlteravel(tx, id);
    if (antes.bloqueadoAte === null && antes.tentativasFalhas === 0) return toDto(antes);

    const depois = await tx.user.update({
      where: { id },
      data: { tentativasFalhas: 0, bloqueadoAte: null },
      select: usuarioSelect,
    });
    await registrarAuditoria(
      {
        acao: AcaoAuditoria.DESBLOQUEIO,
        entidade: ENTIDADE,
        entidadeId: id,
        descricao: depois.nome,
        ...autorAuditoria(autor),
        dadosAntes: snapshot(antes),
        dadosDepois: snapshot(depois),
      },
      ctx,
      tx,
    );
    return toDto(depois);
  });
}

export async function resetarMfa(id: number, autor: AuthUser, ctx: AuditContext): Promise<UsuarioDto> {
  if (id === autor.id) {
    throw acaoNoProprioUsuario('Você não pode redefinir a sua própria verificação em duas etapas. Peça a outro administrador.');
  }

  return prisma.$transaction(async (tx) => {
    const antes = await carregarAlteravel(tx, id);
    const temSegredo =(await tx.user.count({ where: { id, mfaSecret: { not: null } } })) > 0;
    if (!antes.mfaAtivo && !temSegredo) {
      throw new AppError(409, 'MFA_NOT_CONFIGURED', 'Este usuário não tem verificação em duas etapas configurada.');
    }

    await tx.mfaRecoveryCode.deleteMany({ where: { usuarioId: id } });
    const depois = await tx.user.update({
      where: { id },
      data: { mfaAtivo: false, mfaSecret: null, mfaUltimoPasso: null, sessaoVersao: { increment: 1 } },
      select: usuarioSelect,
    });
    await registrarAuditoria(
      {
        acao: AcaoAuditoria.MFA_RESETADO,
        entidade: ENTIDADE,
        entidadeId: id,
        descricao: depois.nome,
        ...autorAuditoria(autor),
        dadosAntes: snapshot(antes),
        dadosDepois: snapshot(depois),
      },
      ctx,
      tx,
    );
    return toDto(depois);
  });
}

function isJsonObjeto(v: Prisma.JsonValue | null): v is Prisma.JsonObject {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function anonimizarSnapshot(v: Prisma.JsonValue | null, nome: string, email: string): Prisma.InputJsonObject | undefined {
  if (!isJsonObjeto(v)) return undefined;
  if (!('nome' in v) && !('email' in v)) return undefined;
  return {
    ...(v as Prisma.InputJsonObject),
    ...('nome' in v ? { nome } : {}),
    ...('email' in v ? { email } : {}),
  };
}

export async function anonimizarUsuario(id: number, autor: AuthUser, ctx: AuditContext): Promise<UsuarioDto> {
  if (id === autor.id) throw acaoNoProprioUsuario('Você não pode anonimizar a sua própria conta.');

  // Senha inutilizável: hash de um valor aleatório descartado (fora da transação: bcrypt é lento).
  const senhaHash = await hashSenha(randomBytes(32).toString('base64url'));
  const nomeAnonimo = `Usuário anonimizado #${id}`;
  const emailAnonimo = `anonimizado-${id}@anonimizado.invalid`;

  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw<Array<{ id: number }>>`SELECT "id" FROM "usuarios" WHERE "id" = ${id} FOR UPDATE`;
      const antes = await carregar(tx, id);
      if (antes.anonimizadoEm) throw usuarioAnonimizado();
      if (antes.ativo) {
        throw new AppError(409, 'USER_ACTIVE', 'Desative o usuário antes de anonimizar os dados pessoais dele.');
      }

      await tx.mfaRecoveryCode.deleteMany({ where: { usuarioId: id } });
      const depois = await tx.user.update({
        where: { id },
        data: {
          nome: nomeAnonimo,
          email: emailAnonimo,
          senhaHash,
          mfaAtivo: false,
          mfaSecret: null,
          mfaUltimoPasso: null,
          trocarSenha: false,
          tentativasFalhas: 0,
          bloqueadoAte: null,
          ultimoAcesso: null,
          sessaoVersao: { increment: 1 },
          anonimizadoEm: new Date(),
        },
        select: usuarioSelect,
      });

      const { count: eventosDoUsuario } = await tx.auditLog.updateMany({
        where: { OR: [{ usuarioId: id }, { usuarioEmail: antes.email }] },
        data: { usuarioEmail: emailAnonimo, ip: null, userAgent: null },
      });

      const sobreUsuario = await tx.auditLog.findMany({
        where: { entidade: ENTIDADE, entidadeId: String(id) },
        select: { id: true, dadosAntes: true, dadosDepois: true },
      });
      for (const log of sobreUsuario) {
        const dadosAntes = anonimizarSnapshot(log.dadosAntes, nomeAnonimo, emailAnonimo);
        const dadosDepois = anonimizarSnapshot(log.dadosDepois, nomeAnonimo, emailAnonimo);
        await tx.auditLog.update({
          where: { id: log.id },
          data: {
            descricao: nomeAnonimo,
            ...(dadosAntes ? { dadosAntes } : {}),
            ...(dadosDepois ? { dadosDepois } : {}),
          },
        });
      }

      await registrarAuditoria(
        {
          acao: AcaoAuditoria.ANONIMIZACAO,
          entidade: ENTIDADE,
          entidadeId: id,
          descricao: nomeAnonimo,
          ...autorAuditoria(autor),
          // Sem nome/e-mail antigos: guardá-los aqui desfaria a anonimização.
          dadosAntes: { anonimizado: false },
          dadosDepois: {
            anonimizado: true,
            nome: nomeAnonimo,
            email: emailAnonimo,
            registrosDeAuditoriaAjustados: eventosDoUsuario + sobreUsuario.length,
          },
        },
        ctx,
        tx,
      );
      return toDto(depois);
    },
    { timeout: 20_000 },
  );
}
