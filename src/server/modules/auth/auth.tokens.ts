import jwt, { type JwtPayload } from 'jsonwebtoken';
import type { CookieOptions, Request, Response } from 'express';
import { cookieSecure, env } from '../../config/env';
import {
  MFA_PENDING_COOKIE,
  PRE_AUTH_SEGUNDOS,
  SESSAO_CURTA_SEGUNDOS,
  SESSAO_LONGA_SEGUNDOS,
  SESSION_COOKIE,
} from './auth.constants';

// Sessão e pré-autenticação usam audiences diferentes: um token de MFA pendente não vale como sessão.
const ISSUER = 'altus-finance';
const AUD_SESSAO = 'altus:session';
const AUD_PRE_AUTH = 'altus:mfa-pending';

const SESSION_PATH = '/api';
const MFA_PATH = '/api/auth';

export interface SessaoToken {
  userId: number;
  mfa: boolean;
  rem: boolean;
  // User.sessaoVersao na emissão; diferente da atual = sessão revogada
  versao: number;
}

export interface PreAuthToken {
  userId: number;
  rem: boolean;
}

function cookieBase(path: string): CookieOptions {
  return { httpOnly: true, sameSite: 'lax', secure: cookieSecure, path };
}

function lerCookie(req: Request, nome: string): string | null {
  const cookies = req.cookies as Record<string, unknown> | undefined;
  const valor = cookies?.[nome];
  return typeof valor === 'string' && valor.length > 0 ? valor : null;
}

function verificar(token: string, audience: string): JwtPayload | null {
  try {
    const payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'], issuer: ISSUER, audience });
    return typeof payload === 'string' ? null : payload;
  } catch {
    return null; // expirado, assinatura inválida, audience errada...
  }
}

function userIdDe(payload: JwtPayload): number | null {
  const id = Number(payload.sub);
  return Number.isInteger(id) && id > 0 ? id : null;
}

export function emitirSessao(
  res: Response,
  userId: number,
  opts: { mfa: boolean; rem: boolean; versao: number },
): void {
  const ttl = opts.rem ? SESSAO_LONGA_SEGUNDOS : SESSAO_CURTA_SEGUNDOS;
  const token = jwt.sign({ mfa: opts.mfa, rem: opts.rem, sv: opts.versao }, env.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: ttl,
    issuer: ISSUER,
    audience: AUD_SESSAO,
    subject: String(userId),
  });
  // Sem maxAge = cookie de sessão (apagado ao fechar o navegador); o JWT expira em 8 h de qualquer forma.
  res.cookie(SESSION_COOKIE, token, { ...cookieBase(SESSION_PATH), ...(opts.rem ? { maxAge: ttl * 1000 } : {}) });
}

export function lerSessao(req: Request): SessaoToken | null {
  const token = lerCookie(req, SESSION_COOKIE);
  if (!token) return null;
  const payload = verificar(token, AUD_SESSAO);
  if (!payload) return null;
  const userId = userIdDe(payload);
  if (!userId) return null;
  // Tokens sem "sv" não são aceitos.
  const versao = typeof payload.sv === 'number' && Number.isInteger(payload.sv) ? payload.sv : null;
  if (versao === null) return null;
  return { userId, mfa: payload.mfa === true, rem: payload.rem === true, versao };
}

export function limparSessao(res: Response): void {
  res.clearCookie(SESSION_COOKIE, cookieBase(SESSION_PATH));
}

export function emitirPreAutenticacao(res: Response, userId: number, rem: boolean): void {
  const token = jwt.sign({ rem }, env.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: PRE_AUTH_SEGUNDOS,
    issuer: ISSUER,
    audience: AUD_PRE_AUTH,
    subject: String(userId),
  });
  res.cookie(MFA_PENDING_COOKIE, token, { ...cookieBase(MFA_PATH), maxAge: PRE_AUTH_SEGUNDOS * 1000 });
}

export function lerPreAutenticacao(req: Request): PreAuthToken | null {
  const token = lerCookie(req, MFA_PENDING_COOKIE);
  if (!token) return null;
  const payload = verificar(token, AUD_PRE_AUTH);
  if (!payload) return null;
  const userId = userIdDe(payload);
  if (!userId) return null;
  return { userId, rem: payload.rem === true };
}

export function limparPreAutenticacao(res: Response): void {
  res.clearCookie(MFA_PENDING_COOKIE, cookieBase(MFA_PATH));
}
