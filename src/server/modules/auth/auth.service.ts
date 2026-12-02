import bcrypt from 'bcryptjs';
import { AcaoAuditoria, Perfil, type User } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { AppError } from '../../errors/AppError';
import { permissoesDoPerfil, type Permissao } from '../../config/permissions';
import { registrarAuditoria, type AuditContext } from '../audit/audit.service';
import { BLOQUEIO_MINUTOS, MAX_TENTATIVAS_LOGIN } from './auth.constants';
import { hashSenha } from '../../lib/senha';
import type { LoginInput, MfaVerifyInput, TrocarSenhaInput } from './auth.schemas';
import {
  cifrarSegredo,
  consumirCodigoRecuperacao,
  gerarCodigosRecuperacao,
  gerarQrCode,
  gerarSegredoTotp,
  hashCodigoRecuperacao,
  validarTotp,
} from './mfa';

const ENTIDADE = 'Auth';

export interface AuthUserDto {
  id: number;
  nome: string;
  email: string;
  perfil: Perfil;
  mfaAtivo: boolean;
  trocarSenha: boolean;
  permissoes: Permissao[];
}

export function toAuthUserDto(
  user: Pick<User, 'id' | 'nome' | 'email' | 'perfil' | 'mfaAtivo' | 'trocarSenha'>,
): AuthUserDto {
  return {
    id: user.id,
    nome: user.nome,
    email: user.email,
    perfil: user.perfil,
    mfaAtivo: user.mfaAtivo,
    trocarSenha: user.trocarSenha,
    permissoes: permissoesDoPerfil(user.perfil),
  };
}

const credenciaisInvalidas = () => new AppError(401, 'INVALID_CREDENTIALS', 'E-mail ou senha incorretos.');

const codigoMfaInvalido = () =>
  new AppError(401, 'INVALID_MFA_CODE', 'Código inválido ou expirado. Confira o aplicativo autenticador e tente novamente.');

const recuperacaoInvalida = () =>
  new AppError(401, 'INVALID_MFA_CODE', 'Código de recuperação inválido ou já utilizado.');

const usuarioInativo = () =>
  new AppError(403, 'USER_INACTIVE', 'Usuário desativado. Fale com o administrador do sistema.');

export const preAutenticacaoExpirada = () =>
  new AppError(401, 'MFA_SESSION_EXPIRED', 'Sua verificação expirou. Entre novamente com e-mail e senha.');

function contaBloqueada(ate: Date): AppError {
  const minutos = Math.max(1, Math.ceil((ate.getTime() - Date.now()) / 60_000));
  return new AppError(
    423,
    'ACCOUNT_LOCKED',
    `Acesso bloqueado temporariamente por excesso de tentativas. Tente novamente em ${minutos} minuto${minutos > 1 ? 's' : ''}.`,
    { bloqueadoAte: ate.toISOString() },
  );
}

// Hash fictício para comparar quando o e-mail não existe (tempo de resposta semelhante).
let dummyHash: Promise<string> | undefined;
function getDummyHash(): Promise<string> {
  dummyHash ??= bcrypt.hash('altus-finance-dummy-password', 12);
  return dummyHash;
}

function estaBloqueado(user: Pick<User, 'bloqueadoAte'>): boolean {
  return user.bloqueadoAte !== null && user.bloqueadoAte.getTime() > Date.now();
}

// Reserva a tentativa antes do bcrypt (SELECT ... FOR UPDATE): requisições simultâneas não testam N senhas.
interface ReservaTentativa {
  tentativa: number;
  bloqueadoAte: Date | null;
}

type ResultadoReserva = { reserva: ReservaTentativa; bloqueadoAte: null } | { reserva: null; bloqueadoAte: Date };

async function reservarTentativa(user: Pick<User, 'id' | 'email'>, ctx: AuditContext): Promise<ReservaTentativa> {
  const resultado = await prisma.$transaction(async (tx): Promise<ResultadoReserva> => {
    await tx.$queryRaw<Array<{ id: number }>>`SELECT "id" FROM "usuarios" WHERE "id" = ${user.id} FOR UPDATE`;
    const atual = await tx.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { tentativasFalhas: true, bloqueadoAte: true },
    });
    const agora = Date.now();
    if (atual.bloqueadoAte && atual.bloqueadoAte.getTime() > agora) {
      return { reserva: null, bloqueadoAte: atual.bloqueadoAte };
    }
    // Bloqueio vencido: começa um novo ciclo de tentativas.
    const tentativa = (atual.bloqueadoAte ? 0 : atual.tentativasFalhas) + 1;
    const bloqueadoAte = tentativa >= MAX_TENTATIVAS_LOGIN ? new Date(agora + BLOQUEIO_MINUTOS * 60_000) : null;
    await tx.user.update({ where: { id: user.id }, data: { tentativasFalhas: tentativa, bloqueadoAte } });
    return { reserva: { tentativa, bloqueadoAte }, bloqueadoAte: null };
  });

  if (resultado.reserva !== null) return resultado.reserva;

  await registrarAuditoria(
    {
      acao: AcaoAuditoria.LOGIN_FALHA,
      entidade: ENTIDADE,
      entidadeId: user.id,
      usuarioId: user.id,
      usuarioEmail: user.email,
      descricao: 'Tentativa durante bloqueio temporário',
    },
    ctx,
  );
  throw contaBloqueada(resultado.bloqueadoAte);
}

async function liberarTentativa(userId: number, reserva: ReservaTentativa): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw<Array<{ id: number }>>`SELECT "id" FROM "usuarios" WHERE "id" = ${userId} FOR UPDATE`;
    const atual = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: { tentativasFalhas: true, bloqueadoAte: true },
    });
    const bloqueioDestaReserva =
      reserva.bloqueadoAte !== null &&
      atual.bloqueadoAte !== null &&
      atual.bloqueadoAte.getTime() === reserva.bloqueadoAte.getTime();
    await tx.user.update({
      where: { id: userId },
      data: {
        tentativasFalhas: Math.max(0, atual.tentativasFalhas - 1),
        ...(bloqueioDestaReserva ? { bloqueadoAte: null } : {}),
      },
    });
  });
}

async function registrarFalha(
  user: Pick<User, 'id' | 'email'>,
  reserva: ReservaTentativa,
  ctx: AuditContext,
  descricao: string,
): Promise<AppError | null> {
  await registrarAuditoria(
    { acao: AcaoAuditoria.LOGIN_FALHA, entidade: ENTIDADE, entidadeId: user.id, usuarioId: user.id, usuarioEmail: user.email, descricao },
    ctx,
  );

  if (!reserva.bloqueadoAte) return null;

  const bloqueadoAte = reserva.bloqueadoAte;
  await registrarAuditoria(
    {
      acao: AcaoAuditoria.LOGIN_BLOQUEADO,
      entidade: ENTIDADE,
      entidadeId: user.id,
      usuarioId: user.id,
      usuarioEmail: user.email,
      descricao: `Conta bloqueada por ${BLOQUEIO_MINUTOS} min após ${MAX_TENTATIVAS_LOGIN} tentativas inválidas`,
    },
    ctx,
  );
  return contaBloqueada(bloqueadoAte);
}

// Checagem não atômica: só para rotas que não testam credencial (/mfa/status, /mfa/setup).
async function rejeitarSeBloqueado(user: User, ctx: AuditContext): Promise<void> {
  if (!estaBloqueado(user) || !user.bloqueadoAte) return;
  await registrarAuditoria(
    {
      acao: AcaoAuditoria.LOGIN_FALHA,
      entidade: ENTIDADE,
      entidadeId: user.id,
      usuarioId: user.id,
      usuarioEmail: user.email,
      descricao: 'Tentativa durante bloqueio temporário',
    },
    ctx,
  );
  throw contaBloqueada(user.bloqueadoAte);
}

// O contador de falhas só é zerado em concluirLogin, para que erros de MFA também contem.
export async function autenticarSenha(input: LoginInput, ctx: AuditContext): Promise<User> {
  const user = await prisma.user.findUnique({ where: { email: input.email } });

  if (!user) {
    await bcrypt.compare(input.senha, await getDummyHash());
    await registrarAuditoria(
      { acao: AcaoAuditoria.LOGIN_FALHA, entidade: ENTIDADE, usuarioEmail: input.email, descricao: 'E-mail não cadastrado' },
      ctx,
    );
    throw credenciaisInvalidas();
  }

  // Reserva atômica da tentativa antes do bcrypt (423 se a conta estiver bloqueada).
  const reserva = await reservarTentativa(user, ctx);

  const senhaOk = await bcrypt.compare(input.senha, user.senhaHash);
  if (!senhaOk) {
    throw (await registrarFalha(user, reserva, ctx, 'Senha incorreta')) ?? credenciaisInvalidas();
  }

  // ADMIN e usuário desativado não concluem o login aqui: devolve a tentativa (o MFA reserva a dele).
  if (!user.ativo || exigeMfa(user)) await liberarTentativa(user.id, reserva);

  // Só revelamos "desativado" para quem acertou a senha.
  if (!user.ativo) {
    await registrarAuditoria(
      {
        acao: AcaoAuditoria.LOGIN_FALHA,
        entidade: ENTIDADE,
        entidadeId: user.id,
        usuarioId: user.id,
        usuarioEmail: user.email,
        descricao: 'Usuário desativado',
      },
      ctx,
    );
    throw usuarioInativo();
  }

  return user;
}

export function exigeMfa(user: Pick<User, 'perfil'>): boolean {
  return user.perfil === Perfil.ADMIN;
}

export async function concluirLogin(user: User, ctx: AuditContext, descricao: string): Promise<User> {
  const atualizado = await prisma.user.update({
    where: { id: user.id },
    data: { tentativasFalhas: 0, bloqueadoAte: null, ultimoAcesso: new Date() },
  });
  await registrarAuditoria(
    { acao: AcaoAuditoria.LOGIN, entidade: ENTIDADE, entidadeId: user.id, usuarioId: user.id, usuarioEmail: user.email, descricao },
    ctx,
  );
  return atualizado;
}

// Incrementar a versão revoga o token atual e as sessões em outros dispositivos.
export async function registrarLogout(userId: number, versao: number, ctx: AuditContext): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.user.updateMany({
      where: { id: userId, sessaoVersao: versao },
      data: { sessaoVersao: { increment: 1 } },
    });
    if (count === 0) return;
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, email: true } });
    await registrarAuditoria(
      { acao: AcaoAuditoria.LOGOUT, entidade: ENTIDADE, entidadeId: user.id, usuarioId: user.id, usuarioEmail: user.email, descricao: 'Logout' },
      ctx,
      tx,
    );
  });
}

export async function trocarSenha(
  userId: number,
  input: TrocarSenhaInput,
  ctx: AuditContext,
): Promise<User> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || !user.ativo) throw AppError.unauthorized('Sessão expirada ou inválida. Faça login novamente.');

  if (!(await bcrypt.compare(input.senhaAtual, user.senhaHash))) {
    throw AppError.badRequest('Senha atual incorreta.', [{ campo: 'senhaAtual', mensagem: 'Senha atual incorreta.' }]);
  }
  if (await bcrypt.compare(input.novaSenha, user.senhaHash)) {
    throw AppError.badRequest('A nova senha deve ser diferente da atual.', [
      { campo: 'novaSenha', mensagem: 'A nova senha deve ser diferente da atual.' },
    ]);
  }

  const senhaHash = await hashSenha(input.novaSenha);
  return prisma.$transaction(async (tx) => {
    // Nova versão: derruba as outras sessões; o chamador emite uma sessão nova para este navegador.
    const atualizado = await tx.user.update({
      where: { id: user.id },
      data: { senhaHash, trocarSenha: false, sessaoVersao: { increment: 1 } },
    });
    await registrarAuditoria(
      {
        acao: AcaoAuditoria.SENHA_ALTERADA,
        entidade: 'User',
        entidadeId: user.id,
        usuarioId: user.id,
        usuarioEmail: user.email,
        descricao: user.nome,
        dadosAntes: { trocarSenha: user.trocarSenha },
        dadosDepois: { trocarSenha: false },
      },
      ctx,
      tx,
    );
    return atualizado;
  });
}

export async function carregarUsuarioPendente(userId: number, ctx: AuditContext): Promise<User> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || !user.ativo || !exigeMfa(user)) throw preAutenticacaoExpirada();
  await rejeitarSeBloqueado(user, ctx);
  return user;
}

export async function iniciarConfiguracaoMfa(
  user: User,
): Promise<{ secret: string; otpauthUrl: string; qrCodeDataUrl: string }> {
  if (user.mfaAtivo) {
    throw new AppError(409, 'MFA_ALREADY_ACTIVE', 'A verificação em duas etapas já está configurada. Informe o código do aplicativo.');
  }
  // Cada chamada gera um novo segredo; o anterior (não ativado) é descartado.
  const secret = gerarSegredoTotp();
  await prisma.user.update({
    where: { id: user.id },
    data: { mfaSecret: cifrarSegredo(user.id, secret), mfaUltimoPasso: null },
  });
  const { otpauthUrl, qrCodeDataUrl } = await gerarQrCode(user.email, secret);
  return { secret, otpauthUrl, qrCodeDataUrl };
}

export async function ativarMfa(user: User, codigo: string, ctx: AuditContext): Promise<{ user: User; recoveryCodes: string[] }> {
  if (user.mfaAtivo) {
    throw new AppError(409, 'MFA_ALREADY_ACTIVE', 'A verificação em duas etapas já está configurada. Informe o código do aplicativo.');
  }
  if (!user.mfaSecret) {
    throw new AppError(409, 'MFA_NOT_CONFIGURED', 'Gere o QR code antes de ativar a verificação em duas etapas.');
  }

  const reserva = await reservarTentativa(user, ctx);
  if (!(await validarTotp(user.id, user.mfaSecret, codigo))) {
    throw (await registrarFalha(user, reserva, ctx, 'Código MFA inválido (ativação)')) ?? codigoMfaInvalido();
  }

  const recoveryCodes = gerarCodigosRecuperacao();
  await prisma.$transaction(async (tx) => {
    await tx.mfaRecoveryCode.deleteMany({ where: { usuarioId: user.id } });
    await tx.mfaRecoveryCode.createMany({
      data: recoveryCodes.map((c) => ({ usuarioId: user.id, codigoHash: hashCodigoRecuperacao(c) })),
    });
    await tx.user.update({ where: { id: user.id }, data: { mfaAtivo: true } });
    await registrarAuditoria(
      {
        acao: AcaoAuditoria.MFA_ATIVADO,
        entidade: 'User',
        entidadeId: user.id,
        usuarioId: user.id,
        usuarioEmail: user.email,
        descricao: 'Verificação em duas etapas (TOTP) ativada',
      },
      ctx,
      tx,
    );
  });

  const logado = await concluirLogin(user, ctx, 'Login com MFA (ativação)');
  return { user: logado, recoveryCodes };
}

export async function verificarMfa(
  user: User,
  input: MfaVerifyInput,
  ctx: AuditContext,
): Promise<{ user: User; codigosRecuperacaoRestantes?: number }> {
  if (!user.mfaAtivo || !user.mfaSecret) {
    throw new AppError(409, 'MFA_NOT_CONFIGURED', 'A verificação em duas etapas ainda não foi configurada.');
  }

  // Reserva atômica antes de conferir o código (mesma regra do login com senha).
  const reserva = await reservarTentativa(user, ctx);

  if (input.code !== undefined) {
    if (!(await validarTotp(user.id, user.mfaSecret, input.code))) {
      throw (await registrarFalha(user, reserva, ctx, 'Código MFA inválido')) ?? codigoMfaInvalido();
    }
    return { user: await concluirLogin(user, ctx, 'Login com MFA (aplicativo autenticador)') };
  }

  const restantes = await consumirCodigoRecuperacao(user.id, input.recoveryCode ?? '');
  if (restantes === null) {
    throw (await registrarFalha(user, reserva, ctx, 'Código de recuperação inválido')) ?? recuperacaoInvalida();
  }
  await registrarAuditoria(
    {
      acao: AcaoAuditoria.MFA_RECUPERACAO_USADA,
      entidade: 'User',
      entidadeId: user.id,
      usuarioId: user.id,
      usuarioEmail: user.email,
      descricao: `Código de recuperação utilizado (restam ${restantes})`,
    },
    ctx,
  );
  return { user: await concluirLogin(user, ctx, 'Login com MFA (código de recuperação)'), codigosRecuperacaoRestantes: restantes };
}
