import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { authenticator } from 'otplib';
import { AcaoAuditoria, Perfil, type User } from '@prisma/client';
import { createApp } from '../src/server/app';
import { prisma } from '../src/server/lib/prisma';
import { cifrarSegredo, gerarCodigosRecuperacao, gerarSegredoTotp, hashCodigoRecuperacao } from '../src/server/modules/auth/mfa';

const DOMINIO = '@vitest.altus.local';
const SENHA = 'SenhaDeTeste#2026';

const app = createApp();
let senhaHash = '';

async function limpar(): Promise<void> {
  await prisma.auditLog.deleteMany({ where: { usuarioEmail: { endsWith: DOMINIO } } });
  // Sobras de execuções interrompidas de outros arquivos (FK para usuarios)
  await prisma.account.deleteMany({ where: { criadoPor: { email: { endsWith: DOMINIO } } } });
  await prisma.report.deleteMany({ where: { geradoPor: { email: { endsWith: DOMINIO } } } });
  await prisma.goal.deleteMany({ where: { criadoPor: { email: { endsWith: DOMINIO } } } });
  await prisma.transaction.deleteMany({ where: { criadoPor: { email: { endsWith: DOMINIO } } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: DOMINIO } } });
}

beforeAll(async () => {
  senhaHash = await bcrypt.hash(SENHA, 4); // custo baixo só nos testes
  await limpar();
});

afterAll(async () => {
  await limpar();
  await prisma.$disconnect();
});

async function criarUsuario(perfil: Perfil, dados: Partial<Pick<User, 'ativo'>> = {}): Promise<User> {
  return prisma.user.create({
    data: {
      nome: `Teste ${perfil}`,
      email: `${perfil.toLowerCase()}-${randomUUID().slice(0, 8)}${DOMINIO}`,
      senhaHash,
      perfil,
      ...dados,
    },
  });
}

async function criarAdminComMfa(): Promise<{ user: User; secret: string; codes: string[] }> {
  const user = await criarUsuario(Perfil.ADMIN);
  const secret = gerarSegredoTotp();
  const codes = gerarCodigosRecuperacao();
  await prisma.user.update({ where: { id: user.id }, data: { mfaAtivo: true, mfaSecret: cifrarSegredo(user.id, secret) } });
  await prisma.mfaRecoveryCode.createMany({
    data: codes.map((c) => ({ usuarioId: user.id, codigoHash: hashCodigoRecuperacao(c) })),
  });
  return { user, secret, codes };
}

function setCookies(res: request.Response): string[] {
  const raw: unknown = res.headers['set-cookie'];
  if (Array.isArray(raw)) return raw.map(String);
  return typeof raw === 'string' ? [raw] : [];
}

function cookie(res: request.Response, nome: string): string | undefined {
  return setCookies(res).find((c) => c.startsWith(`${nome}=`) && !c.startsWith(`${nome}=;`));
}

/** Um código de 6 dígitos que não é válido agora para o segredo. */
function codigoInvalido(secret: string): string {
  for (let n = 0; n < 1000; n += 1) {
    const c = String((123_456 + n * 7_919) % 1_000_000).padStart(6, '0');
    if (authenticator.checkDelta(c, secret) === null) return c;
  }
  throw new Error('não foi possível gerar código inválido');
}

function login(agent: ReturnType<typeof request.agent>, email: string, senha = SENHA, manterConectado = false) {
  return agent.post('/api/auth/login').send({ email, senha, manterConectado });
}

async function contarAuditoria(email: string, acao: AcaoAuditoria): Promise<number> {
  return prisma.auditLog.count({ where: { usuarioEmail: email, acao } });
}

describe('POST /api/auth/login', () => {
  it('autentica FINANCEIRO, emite cookie httpOnly de sessão e GET /me devolve o usuário', async () => {
    const user = await criarUsuario(Perfil.FINANCEIRO);
    const agent = request.agent(app);

    const res = await login(agent, user.email.toUpperCase()); // e-mail normalizado para minúsculas
    expect(res.status).toBe(200);
    expect(res.body.mfaRequired).toBe(false);
    expect(res.body.user).toMatchObject({ id: user.id, email: user.email, perfil: 'FINANCEIRO' });
    expect(res.body.user.permissoes).toContain('transacoes:registrar');
    expect(res.body.user).not.toHaveProperty('senhaHash');

    const sessao = cookie(res, 'altus_session');
    expect(sessao).toBeDefined();
    expect(sessao).toMatch(/HttpOnly/i);
    expect(sessao).toMatch(/SameSite=Lax/i);
    expect(sessao).not.toMatch(/Max-Age/i); // sem "manter conectado" = cookie de sessão

    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(user.email);

    const db = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(db.ultimoAcesso).not.toBeNull();
    expect(db.tentativasFalhas).toBe(0);
    expect(await contarAuditoria(user.email, AcaoAuditoria.LOGIN)).toBe(1);
  });

  it('"manter conectado" emite cookie persistente de 7 dias', async () => {
    const user = await criarUsuario(Perfil.GESTOR);
    const res = await login(request.agent(app), user.email, SENHA, true);
    expect(res.status).toBe(200);
    expect(cookie(res, 'altus_session')).toMatch(/Max-Age=604800/);
  });

  it('senha errada → 401 genérico, conta a tentativa e audita LOGIN_FALHA', async () => {
    const user = await criarUsuario(Perfil.FINANCEIRO);
    const res = await login(request.agent(app), user.email, 'senha-errada');

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(res.body.error.message).toBe('E-mail ou senha incorretos.');
    expect(cookie(res, 'altus_session')).toBeUndefined();

    const db = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(db.tentativasFalhas).toBe(1);
    expect(await contarAuditoria(user.email, AcaoAuditoria.LOGIN_FALHA)).toBe(1);
  });

  it('e-mail inexistente → mesma resposta genérica', async () => {
    const email = `ninguem-${randomUUID().slice(0, 8)}${DOMINIO}`;
    const res = await login(request.agent(app), email);
    expect(res.status).toBe(401);
    expect(res.body.error.message).toBe('E-mail ou senha incorretos.');
    expect(await contarAuditoria(email, AcaoAuditoria.LOGIN_FALHA)).toBe(1);
  });

  it('bloqueia após 5 falhas por 15 min, mesmo com a senha correta; libera depois do prazo', async () => {
    const user = await criarUsuario(Perfil.FINANCEIRO);
    const agent = request.agent(app);

    for (let i = 1; i <= 4; i += 1) {
      const r = await login(agent, user.email, 'errada');
      expect(r.status).toBe(401);
    }
    const quinta = await login(agent, user.email, 'errada');
    expect(quinta.status).toBe(423);
    expect(quinta.body.error.code).toBe('ACCOUNT_LOCKED');

    const comSenhaCerta = await login(agent, user.email);
    expect(comSenhaCerta.status).toBe(423);

    const db = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(db.bloqueadoAte).not.toBeNull();
    const minutos = ((db.bloqueadoAte as Date).getTime() - Date.now()) / 60_000;
    expect(minutos).toBeGreaterThan(14);
    expect(minutos).toBeLessThanOrEqual(15);
    expect(await contarAuditoria(user.email, AcaoAuditoria.LOGIN_BLOQUEADO)).toBe(1);

    // Simula o fim do bloqueio
    await prisma.user.update({ where: { id: user.id }, data: { bloqueadoAte: new Date(Date.now() - 1000) } });
    const depois = await login(agent, user.email);
    expect(depois.status).toBe(200);
  });

  it('login bem-sucedido zera o contador de falhas', async () => {
    const user = await criarUsuario(Perfil.GESTOR);
    const agent = request.agent(app);
    await login(agent, user.email, 'errada');
    await login(agent, user.email, 'errada');
    expect((await login(agent, user.email)).status).toBe(200);
    const db = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(db.tentativasFalhas).toBe(0);
  });

  it('usuário inativo não entra', async () => {
    const user = await criarUsuario(Perfil.FINANCEIRO, { ativo: false });
    const res = await login(request.agent(app), user.email);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('USER_INACTIVE');
    expect(cookie(res, 'altus_session')).toBeUndefined();
  });

  it('valida o corpo da requisição', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'nao-e-email', senha: '' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
  });
});

describe('MFA do Administrador', () => {
  it('ADMIN com senha correta recebe mfaRequired e nenhuma sessão completa', async () => {
    const admin = await criarUsuario(Perfil.ADMIN);
    const agent = request.agent(app);

    const res = await login(agent, admin.email);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ mfaRequired: true, mfaSetupRequired: true });
    expect(cookie(res, 'altus_session')).toBeUndefined();
    expect(cookie(res, 'altus_mfa')).toMatch(/HttpOnly/i);

    expect((await agent.get('/api/auth/me')).status).toBe(401);
    expect((await agent.get('/api/users')).status).toBe(401);
  });

  it('configura (QR + segredo criptografado), rejeita código inválido e ativa com TOTP válido', async () => {
    const admin = await criarUsuario(Perfil.ADMIN);
    const agent = request.agent(app);
    await login(agent, admin.email);

    const status = await agent.get('/api/auth/mfa/status');
    expect(status.body).toEqual({ mfaSetupRequired: true, email: admin.email });

    const setup = await agent.post('/api/auth/mfa/setup');
    expect(setup.status).toBe(200);
    const secret: string = setup.body.secret;
    expect(setup.body.otpauthUrl).toMatch(/^otpauth:\/\/totp\//);
    expect(setup.body.qrCodeDataUrl).toMatch(/^data:image\/png;base64,/);

    const salvo = await prisma.user.findUniqueOrThrow({ where: { id: admin.id } });
    expect(salvo.mfaAtivo).toBe(false);
    expect(salvo.mfaSecret).toBeTruthy();
    expect(salvo.mfaSecret).not.toContain(secret); // nunca em texto puro

    const errado = await agent.post('/api/auth/mfa/activate').send({ code: codigoInvalido(secret) });
    expect(errado.status).toBe(401);
    expect(errado.body.error.code).toBe('INVALID_MFA_CODE');
    expect((await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).tentativasFalhas).toBe(1);

    const ok = await agent.post('/api/auth/mfa/activate').send({ code: authenticator.generate(secret) });
    expect(ok.status).toBe(200);
    expect(ok.body.user.perfil).toBe('ADMIN');
    const codes: string[] = ok.body.recoveryCodes;
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    expect(cookie(ok, 'altus_session')).toBeDefined();

    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.user.permissoes).toContain('usuarios:gerenciar');

    const ativado = await prisma.user.findUniqueOrThrow({ where: { id: admin.id } });
    expect(ativado.mfaAtivo).toBe(true);
    expect(ativado.tentativasFalhas).toBe(0);
    const hashes = await prisma.mfaRecoveryCode.findMany({ where: { usuarioId: admin.id } });
    expect(hashes).toHaveLength(10);
    expect(hashes.map((h) => h.codigoHash)).not.toContain(codes[0]); // só o hash é gravado
    expect(await contarAuditoria(admin.email, AcaoAuditoria.MFA_ATIVADO)).toBe(1);

    await agent.post('/api/auth/logout');
    await login(agent, admin.email);
    expect((await agent.post('/api/auth/mfa/setup')).status).toBe(409);
  });

  it('verifica TOTP: inválido → 401 e conta tentativa; válido → sessão; mesmo código não é aceito duas vezes', async () => {
    const { user, secret } = await criarAdminComMfa();
    const agent = request.agent(app);

    const pre = await login(agent, user.email);
    expect(pre.body).toEqual({ mfaRequired: true, mfaSetupRequired: false });

    const errado = await agent.post('/api/auth/mfa/verify').send({ code: codigoInvalido(secret) });
    expect(errado.status).toBe(401);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).tentativasFalhas).toBe(1);

    const codigo = authenticator.generate(secret);
    const ok = await agent.post('/api/auth/mfa/verify').send({ code: codigo });
    expect(ok.status).toBe(200);
    expect(cookie(ok, 'altus_session')).toBeDefined();
    expect((await agent.get('/api/auth/me')).status).toBe(200);

    await agent.post('/api/auth/logout');
    await login(agent, user.email);
    const replay = await agent.post('/api/auth/mfa/verify').send({ code: codigo });
    expect(replay.status).toBe(401);
  });

  it('código de recuperação funciona uma única vez', async () => {
    const { user, codes } = await criarAdminComMfa();
    const agent = request.agent(app);

    await login(agent, user.email);
    const ok = await agent.post('/api/auth/mfa/verify').send({ recoveryCode: codes[0].toLowerCase() });
    expect(ok.status).toBe(200);
    expect(ok.body.codigosRecuperacaoRestantes).toBe(9);
    expect(await contarAuditoria(user.email, AcaoAuditoria.MFA_RECUPERACAO_USADA)).toBe(1);

    await agent.post('/api/auth/logout');
    await login(agent, user.email);
    const reuso = await agent.post('/api/auth/mfa/verify').send({ recoveryCode: codes[0] });
    expect(reuso.status).toBe(401);
    expect(reuso.body.error.code).toBe('INVALID_MFA_CODE');
  });

  it('erros de MFA contam para o bloqueio e encerram a pré-autenticação', async () => {
    const { user, secret } = await criarAdminComMfa();
    const agent = request.agent(app);
    await login(agent, user.email);

    const invalido = codigoInvalido(secret);
    for (let i = 1; i <= 4; i += 1) {
      expect((await agent.post('/api/auth/mfa/verify').send({ code: invalido })).status).toBe(401);
    }
    const quinta = await agent.post('/api/auth/mfa/verify').send({ code: invalido });
    expect(quinta.status).toBe(423);

    expect((await agent.get('/api/auth/mfa/status')).status).toBe(401);
    expect((await login(agent, user.email)).status).toBe(423);
  });

  it('rotas de MFA sem pré-autenticação → 401', async () => {
    const res = await request(app).post('/api/auth/mfa/verify').send({ code: '123456' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('MFA_SESSION_EXPIRED');
  });
});

describe('Sessão e RBAC', () => {
  it('logout apaga a sessão e audita LOGOUT', async () => {
    const user = await criarUsuario(Perfil.FINANCEIRO);
    const agent = request.agent(app);
    await login(agent, user.email);

    const out = await agent.post('/api/auth/logout');
    expect(out.status).toBe(204);
    expect((await agent.get('/api/auth/me')).status).toBe(401);
    expect(await contarAuditoria(user.email, AcaoAuditoria.LOGOUT)).toBe(1);
  });

  it('sem sessão → 401 nos módulos', async () => {
    const res = await request(app).get('/api/transactions');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('requireRole nega 403 para perfil sem permissão', async () => {
    const fin = await criarUsuario(Perfil.FINANCEIRO);
    const finAgent = request.agent(app);
    await login(finAgent, fin.email);
    expect((await finAgent.get('/api/users')).status).toBe(403);
    expect((await finAgent.get('/api/audit')).status).toBe(403);
    expect((await finAgent.get('/api/goals')).status).toBe(200);
    expect((await finAgent.post('/api/goals').send({})).status).toBe(403);
    expect((await finAgent.get('/api/transactions')).status).toBe(200);

    const gestor = await criarUsuario(Perfil.GESTOR);
    const gestorAgent = request.agent(app);
    await login(gestorAgent, gestor.email);
    const negado = await gestorAgent.get('/api/accounts');
    expect(negado.status).toBe(403);
    expect(negado.body.error.code).toBe('FORBIDDEN');
  });

  it('ADMIN com MFA acessa usuários e auditoria', async () => {
    const { user, secret } = await criarAdminComMfa();
    const agent = request.agent(app);
    await login(agent, user.email);
    await agent.post('/api/auth/mfa/verify').send({ code: authenticator.generate(secret) });

    expect((await agent.get('/api/users')).status).toBe(200);
    expect((await agent.get('/api/audit')).status).toBe(200);
  });

  it('logout revoga o token no servidor: um cookie copiado antes do logout deixa de valer', async () => {
    const user = await criarUsuario(Perfil.FINANCEIRO);
    const res = await login(request.agent(app), user.email);
    const copia = cookie(res, 'altus_session')?.split(';')[0] ?? '';
    expect((await request(app).get('/api/auth/me').set('Cookie', copia)).status).toBe(200);

    expect((await request(app).post('/api/auth/logout').set('Cookie', copia)).status).toBe(204);
    expect((await request(app).get('/api/auth/me').set('Cookie', copia)).status).toBe(401);
    expect(await contarAuditoria(user.email, AcaoAuditoria.LOGOUT)).toBe(1);

    expect((await login(request.agent(app), user.email)).status).toBe(200);
  });

  it('usuário desativado perde a sessão na próxima requisição', async () => {
    const user = await criarUsuario(Perfil.GESTOR);
    const agent = request.agent(app);
    await login(agent, user.email);
    await prisma.user.update({ where: { id: user.id }, data: { ativo: false } });
    expect((await agent.get('/api/auth/me')).status).toBe(401);
  });
});
