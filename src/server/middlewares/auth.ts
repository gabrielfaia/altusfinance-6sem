import type { Request, RequestHandler } from 'express';
import type { Perfil } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { AppError } from '../errors/AppError';
import { perfisCom, type Permissao } from '../config/permissions';
import { lerSessao, limparSessao } from '../modules/auth/auth.tokens';
import type { AuthUser } from '../types/express';

const SESSAO_INVALIDA = 'Sessão expirada ou inválida. Faça login novamente.';

export const trocaDeSenhaObrigatoria = () =>
  new AppError(403, 'PASSWORD_CHANGE_REQUIRED', 'Defina uma nova senha para continuar usando o sistema.');

// Usuário relido a cada requisição; sessaoVersao do JWT diferente da atual = sessão revogada.
function criarRequireAuth(permitirTrocaDeSenhaPendente: boolean): RequestHandler {
  return async (req, res, next) => {
    const sessao = lerSessao(req);
    if (!sessao) throw AppError.unauthorized(SESSAO_INVALIDA);

    const user = await prisma.user.findUnique({
      where: { id: sessao.userId },
      select: {
        id: true,
        nome: true,
        email: true,
        perfil: true,
        ativo: true,
        mfaAtivo: true,
        trocarSenha: true,
        sessaoVersao: true,
      },
    });

    if (!user || !user.ativo || user.sessaoVersao !== sessao.versao || (user.perfil === 'ADMIN' && !sessao.mfa)) {
      limparSessao(res);
      throw AppError.unauthorized(SESSAO_INVALIDA);
    }

    if (user.trocarSenha && !permitirTrocaDeSenhaPendente) throw trocaDeSenhaObrigatoria();

    req.user = {
      id: user.id,
      nome: user.nome,
      email: user.email,
      perfil: user.perfil,
      mfaAtivo: user.mfaAtivo,
      trocarSenha: user.trocarSenha,
    };
    next();
  };
}

export const requireAuth: RequestHandler = criarRequireAuth(false);

// Aceita troca de senha pendente: só para /auth/me e /auth/trocar-senha.
export const requireAuthPermitindoTrocaDeSenha: RequestHandler = criarRequireAuth(true);

export function requireRole(...perfis: readonly Perfil[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) throw AppError.unauthorized(SESSAO_INVALIDA);
    if (!perfis.includes(req.user.perfil)) throw AppError.forbidden();
    next();
  };
}

export function requirePermission(permissao: Permissao): RequestHandler {
  return requireRole(...perfisCom(permissao));
}

export function usuarioAutenticado(req: Request): AuthUser {
  if (!req.user) throw AppError.unauthorized(SESSAO_INVALIDA);
  return req.user;
}
