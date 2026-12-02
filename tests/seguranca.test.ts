import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { authenticator } from 'otplib';
import { AcaoAuditoria, Perfil, type User } from '@prisma/client';
import { createApp } from '../src/server/app';
import { prisma } from '../src/server/lib/prisma';
import { cifrarSegredo, gerarSegredoTotp } from '../src/server/modules/auth/mfa';

const DOMINIO = '@vitest.altus.local';
const SENHA = 'SenhaDeTeste#2026';
const RUN = randomUUID().slice(0, 8);

const app = createApp();
type Agent = ReturnType<typeof request.agent>;

let senhaHash = '';

async function limpar(): Promise<void> {
  await prisma.auditLog.deleteMany({ where: { usuarioEmail: { endsWith: DOMINIO } } });
  await prisma.account.deleteMany({ where: { criadoPor: { email: { endsWith: DOMINIO } } } });
  await prisma.report.deleteMany({ where: { geradoPor: { email: { endsWith: DOMINIO } } } });
  await prisma.goal.deleteMany({ where: { criadoPor: { email: { endsWith: DOMINIO } } } });
  await prisma.transaction.deleteMany({ where: { criadoPor: { email: { endsWith: DOMINIO } } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: DOMINIO } } });
}

beforeAll(async () => {
  senhaHash = await bcrypt.hash(SENHA, 4);
  await limpar();
});

afterAll(async () => {
  await limpar();
  await prisma.$disconnect();
});

async function criarUsuario(perfil: Perfil): Promise<User> {
  return prisma.user.create({
    data: {
      nome: `Vitest ${RUN} ${perfil}`,
      email: `seg-${perfil.toLowerCase()}-${RUN}-${randomUUID().slice(0, 6)}${DOMINIO}`,
      senhaHash,
      perfil,
    },
  });
}

async function logar(user: User): Promise<Agent> {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ email: user.email, senha: SENHA });
  expect(res.status).toBe(200);
  return agent;
}

async function criarAdminComMfa(): Promise<{ user: User; secret: string }> {
  const user = await criarUsuario(Perfil.ADMIN);
  const secret = gerarSegredoTotp();
  await prisma.user.update({ where: { id: user.id }, data: { mfaAtivo: true, mfaSecret: cifrarSegredo(user.id, secret) } });
  return { user, secret };
}

/** Um código de 6 dígitos que não é válido agora para o segredo. */
function codigoInvalido(secret: string): string {
  for (let n = 0; n < 1000; n += 1) {
    const c = String((654_321 + n * 7_919) % 1_000_000).padStart(6, '0');
    if (authenticator.checkDelta(c, secret) === null) return c;
  }
  throw new Error('não foi possível gerar código inválido');
}

describe('datas inexistentes nos filtros → 400', () => {
  it('transações e contas: de=2026-02-30 → 400 com details (antes: 500)', async () => {
    const fin = await logar(await criarUsuario(Perfil.FINANCEIRO));

    const tx = await fin.get('/api/transactions').query({ de: '2026-02-30', ate: '2026-03-01' });
    expect(tx.status).toBe(400);
    expect(tx.body.error.code).toBe('BAD_REQUEST');

    const contas = await fin.get('/api/accounts').query({ de: '2026-02-30', ate: '2026-03-01' });
    expect(contas.status).toBe(400);
    expect(contas.body.error.code).toBe('BAD_REQUEST');

    expect((await fin.get('/api/transactions').query({ de: '2026-02-31', ate: '2026-13-01' })).status).toBe(400);
    expect((await fin.get('/api/accounts').query({ de: '2026-03-01', ate: '2026-02-30' })).status).toBe(400);
    expect((await fin.get('/api/transactions').query({ de: '2026-03-01', ate: '2026-03-31' })).status).toBe(200);
    expect((await fin.get('/api/transactions').query({ de: '2026-03-31', ate: '2026-03-01' })).status).toBe(400);
  });

  it('auditoria: instante inválido ou dia inexistente → 400', async () => {
    const { user, secret } = await criarAdminComMfa();
    const agent = await logar(user);
    expect((await agent.post('/api/auth/mfa/verify').send({ code: authenticator.generate(secret) })).status).toBe(200);

    expect((await agent.get('/api/audit').query({ de: 'nao-e-data', ate: '2026-03-01T00:00:00.000Z' })).status).toBe(400);
    expect((await agent.get('/api/audit').query({ de: '2026-02-30T00:00:00.000Z', ate: '2026-03-01T00:00:00.000Z' })).status).toBe(400);
    expect((await agent.get('/api/audit').query({ de: '2026-02-01T00:00:00.000Z', ate: '2026-03-01T00:00:00.000Z' })).status).toBe(200);
  });
});

describe('Gestor vê contas só pelos relatórios', () => {
  it('relatórios de contas e inadimplência → 200; /api/accounts → 403', async () => {
    const gestor = await logar(await criarUsuario(Perfil.GESTOR));
    const periodo = { de: '2026-01-01', ate: '2026-12-31' };

    for (const tipo of ['CONTAS_PAGAR', 'CONTAS_RECEBER', 'INADIMPLENCIA']) {
      const res = await gestor.get('/api/reports/dados').query({ tipo, ...periodo });
      expect(res.status, tipo).toBe(200);
      expect(res.body.tipo).toBe(tipo);
    }

    const lista = await gestor.get('/api/accounts');
    expect(lista.status).toBe(403);
    expect(lista.body.error.code).toBe('FORBIDDEN');
    expect((await gestor.get('/api/accounts/alertas')).status).toBe(403);
    expect((await gestor.post('/api/accounts').send({})).status).toBe(403);
  });
});

describe('bloqueio com requisições paralelas', () => {
  it('10 logins errados em paralelo: no máximo 5 respostas 401, as demais 423, e a conta fica bloqueada', async () => {
    const user = await criarUsuario(Perfil.FINANCEIRO);

    const respostas = await Promise.all(
      Array.from({ length: 10 }, () => request(app).post('/api/auth/login').send({ email: user.email, senha: 'senha-errada-1' })),
    );
    const status = respostas.map((r) => r.status);
    const n401 = status.filter((s) => s === 401).length;
    const n423 = status.filter((s) => s === 423).length;

    expect(n401).toBeLessThanOrEqual(5);
    expect(n401 + n423).toBe(10);
    for (const r of respostas.filter((x) => x.status === 401)) expect(r.body.error.code).toBe('INVALID_CREDENTIALS');
    for (const r of respostas.filter((x) => x.status === 423)) expect(r.body.error.code).toBe('ACCOUNT_LOCKED');

    const db = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(db.bloqueadoAte).not.toBeNull();
    expect((db.bloqueadoAte as Date).getTime()).toBeGreaterThan(Date.now());
    expect(await prisma.auditLog.count({ where: { usuarioEmail: user.email, acao: AcaoAuditoria.LOGIN_BLOQUEADO } })).toBe(1);

    expect((await request(app).post('/api/auth/login').send({ email: user.email, senha: SENHA })).status).toBe(423);

    // Fim do bloqueio (simulado): a senha correta volta a funcionar e zera o contador
    await prisma.user.update({ where: { id: user.id }, data: { bloqueadoAte: new Date(Date.now() - 1000) } });
    const ok = await request(app).post('/api/auth/login').send({ email: user.email, senha: SENHA });
    expect(ok.status).toBe(200);
    const depois = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(depois.tentativasFalhas).toBe(0);
    expect(depois.bloqueadoAte).toBeNull();
  });

  it('desbloqueio pelo administrador também libera o login', async () => {
    const user = await criarUsuario(Perfil.GESTOR);
    await Promise.all(
      Array.from({ length: 6 }, () => request(app).post('/api/auth/login').send({ email: user.email, senha: 'errada-2' })),
    );
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).bloqueadoAte).not.toBeNull();

    const { user: adm, secret } = await criarAdminComMfa();
    const admAgent = await logar(adm);
    expect((await admAgent.post('/api/auth/mfa/verify').send({ code: authenticator.generate(secret) })).status).toBe(200);
    expect((await admAgent.post(`/api/users/${user.id}/desbloquear`)).status).toBe(200);

    expect((await request(app).post('/api/auth/login').send({ email: user.email, senha: SENHA })).status).toBe(200);
  });

  it('senha correta do ADMIN não consome tentativa (o MFA reserva a dele)', async () => {
    const { user } = await criarAdminComMfa();
    const res = await request(app).post('/api/auth/login').send({ email: user.email, senha: SENHA });
    expect(res.status).toBe(200);
    expect(res.body.mfaRequired).toBe(true);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).tentativasFalhas).toBe(0);
  });

  it('MFA: 10 códigos errados em paralelo → no máximo 5 respostas 401 e a conta fica bloqueada', async () => {
    const { user, secret } = await criarAdminComMfa();
    const agent = await logar(user);
    const errado = codigoInvalido(secret);

    const respostas = await Promise.all(Array.from({ length: 10 }, () => agent.post('/api/auth/mfa/verify').send({ code: errado })));
    const n401 = respostas.filter((r) => r.status === 401).length;
    const n423 = respostas.filter((r) => r.status === 423).length;
    expect(n401).toBeLessThanOrEqual(5);
    expect(n401 + n423).toBe(10);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).bloqueadoAte).not.toBeNull();
  });
});

describe('Cache-Control: no-store em /api', () => {
  it('GET /api/auth/me (com e sem sessão) e POST /api/auth/mfa/setup', async () => {
    const fin = await logar(await criarUsuario(Perfil.FINANCEIRO));
    const me = await fin.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.headers['cache-control']).toBe('no-store');

    const semSessao = await request(app).get('/api/auth/me');
    expect(semSessao.status).toBe(401);
    expect(semSessao.headers['cache-control']).toBe('no-store');

    const admin = await criarUsuario(Perfil.ADMIN); // sem MFA ainda: cadastro
    const pre = await logar(admin);
    const setup = await pre.post('/api/auth/mfa/setup');
    expect(setup.status).toBe(200);
    expect(setup.body.secret).toBeTruthy();
    expect(setup.headers['cache-control']).toBe('no-store');

    expect((await fin.get('/api/transactions')).headers['cache-control']).toBe('no-store');
    expect((await fin.get('/api/accounts')).headers['cache-control']).toBe('no-store');
  });
});
