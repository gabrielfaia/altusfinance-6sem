import { Router, type Request, type Response } from 'express';
import type { User } from '@prisma/client';
import { AppError } from '../../errors/AppError';
import { requireAuth, requireAuthPermitindoTrocaDeSenha, usuarioAutenticado } from '../../middlewares/auth';
import { exportarMeusDados } from './privacidade.service';
import { authRateLimit } from '../../middlewares/rateLimit';
import { auditContext } from '../audit/audit.service';
import { loginSchema, mfaActivateSchema, mfaVerifySchema, trocarSenhaSchema } from './auth.schemas';
import {
  ativarMfa,
  autenticarSenha,
  carregarUsuarioPendente,
  concluirLogin,
  exigeMfa,
  iniciarConfiguracaoMfa,
  preAutenticacaoExpirada,
  registrarLogout,
  toAuthUserDto,
  trocarSenha,
  verificarMfa,
} from './auth.service';
import {
  emitirPreAutenticacao,
  emitirSessao,
  lerPreAutenticacao,
  lerSessao,
  limparPreAutenticacao,
  limparSessao,
} from './auth.tokens';

export const authRoutes = Router();

authRoutes.post('/login', authRateLimit, async (req, res) => {
  const input = loginSchema.parse(req.body);
  const ctx = auditContext(req);

  const user = await autenticarSenha(input, ctx);

  // Login válido substitui qualquer sessão/pré-autenticação anterior deste navegador.
  limparSessao(res);
  limparPreAutenticacao(res);

  if (exigeMfa(user)) {
    emitirPreAutenticacao(res, user.id, input.manterConectado);
    res.json({ mfaRequired: true, mfaSetupRequired: !user.mfaAtivo });
    return;
  }

  const logado = await concluirLogin(user, ctx, 'Login');
  emitirSessao(res, logado.id, { mfa: false, rem: input.manterConectado, versao: logado.sessaoVersao });
  res.json({ mfaRequired: false, user: toAuthUserDto(logado) });
});

async function usuarioPendente(req: Request, res: Response): Promise<{ user: User; rem: boolean }> {
  const pre = lerPreAutenticacao(req);
  if (!pre) {
    limparPreAutenticacao(res);
    throw preAutenticacaoExpirada();
  }
  try {
    return { user: await carregarUsuarioPendente(pre.userId, auditContext(req)), rem: pre.rem };
  } catch (err) {
    limparPreAutenticacao(res);
    throw err;
  }
}

function encerrarSeBloqueado(res: Response, err: unknown): never {
  if (err instanceof AppError && err.code === 'ACCOUNT_LOCKED') limparPreAutenticacao(res);
  throw err;
}

authRoutes.get('/mfa/status', async (req, res) => {
  const { user } = await usuarioPendente(req, res);
  res.json({ mfaSetupRequired: !user.mfaAtivo, email: user.email });
});

authRoutes.post('/mfa/setup', authRateLimit, async (req, res) => {
  const { user } = await usuarioPendente(req, res);
  res.json(await iniciarConfiguracaoMfa(user));
});

authRoutes.post('/mfa/activate', authRateLimit, async (req, res) => {
  const { code } = mfaActivateSchema.parse(req.body);
  const { user, rem } = await usuarioPendente(req, res);
  const resultado = await ativarMfa(user, code, auditContext(req)).catch((err: unknown) => encerrarSeBloqueado(res, err));

  limparPreAutenticacao(res);
  emitirSessao(res, resultado.user.id, { mfa: true, rem, versao: resultado.user.sessaoVersao });
  res.json({ user: toAuthUserDto(resultado.user), recoveryCodes: resultado.recoveryCodes });
});

authRoutes.post('/mfa/verify', authRateLimit, async (req, res) => {
  const input = mfaVerifySchema.parse(req.body);
  const { user, rem } = await usuarioPendente(req, res);
  const resultado = await verificarMfa(user, input, auditContext(req)).catch((err: unknown) => encerrarSeBloqueado(res, err));

  limparPreAutenticacao(res);
  emitirSessao(res, resultado.user.id, { mfa: true, rem, versao: resultado.user.sessaoVersao });
  res.json({
    user: toAuthUserDto(resultado.user),
    ...(resultado.codigosRecuperacaoRestantes !== undefined
      ? { codigosRecuperacaoRestantes: resultado.codigosRecuperacaoRestantes }
      : {}),
  });
});

authRoutes.post('/logout', async (req, res) => {
  const sessao = lerSessao(req);
  if (sessao) await registrarLogout(sessao.userId, sessao.versao, auditContext(req));
  limparSessao(res);
  limparPreAutenticacao(res);
  res.status(204).end();
});

authRoutes.get('/me', requireAuthPermitindoTrocaDeSenha, (req, res) => {
  res.json({ user: toAuthUserDto(usuarioAutenticado(req)) });
});

authRoutes.post('/trocar-senha', authRateLimit, requireAuthPermitindoTrocaDeSenha, async (req, res) => {
  const input = trocarSenhaSchema.parse(req.body);
  const sessao = lerSessao(req);
  if (!sessao) throw AppError.unauthorized('Sessão expirada ou inválida. Faça login novamente.');

  const atualizado = await trocarSenha(usuarioAutenticado(req).id, input, auditContext(req));
  emitirSessao(res, atualizado.id, { mfa: sessao.mfa, rem: sessao.rem, versao: atualizado.sessaoVersao });
  res.json({ user: toAuthUserDto(atualizado) });
});

authRoutes.get('/meus-dados', requireAuth, async (req, res) => {
  const dados = await exportarMeusDados(usuarioAutenticado(req).id, auditContext(req));
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="altus-meus-dados-${dados.titular.id}-${dados.geradoEm.slice(0, 10)}.json"`,
  );
  res.json(dados);
});
