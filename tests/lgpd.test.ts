import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { authenticator } from 'otplib';
import { AcaoAuditoria, Perfil, Prisma, TipoMovimentacao, type User } from '@prisma/client';
import { createApp } from '../src/server/app';
import { prisma } from '../src/server/lib/prisma';
import { normalizarBusca } from '../src/server/lib/busca';
import { cifrarSegredo, gerarCodigosRecuperacao, gerarSegredoTotp, hashCodigoRecuperacao } from '../src/server/modules/auth/mfa';

// Usuários anonimizados perdem o e-mail do domínio de teste: são apagados pelo id ao final
const DOMINIO = '@vitest.altus.local';
const SENHA = 'SenhaDeTeste#2026';
const RUN = randomUUID().slice(0, 8);

const app = createApp();
type Agent = ReturnType<typeof request.agent>;

let senhaHash = '';
let adminAgent: Agent;
const anonimizados: number[] = [];

const SENSIVEIS = ['senhaHash', 'mfaSecret', 'mfaUltimoPasso', 'sessaoVersao', 'codigosRecuperacao', 'codigoHash', 'buscaNormalizada'];

async function limparAnonimizados(): Promise<void> {
  if (anonimizados.length === 0) return;
  const ids = anonimizados.map(String);
  await prisma.auditLog.deleteMany({
    where: { OR: [{ usuarioId: { in: anonimizados } }, { entidade: 'User', entidadeId: { in: ids } }] },
  });
  await prisma.transaction.deleteMany({ where: { criadoPorId: { in: anonimizados } } });
  await prisma.user.deleteMany({ where: { id: { in: anonimizados } } });
}

async function limpar(): Promise<void> {
  await prisma.auditLog.deleteMany({ where: { usuarioEmail: { endsWith: DOMINIO } } });
  await prisma.account.deleteMany({ where: { criadoPor: { email: { endsWith: DOMINIO } } } });
  await prisma.report.deleteMany({ where: { geradoPor: { email: { endsWith: DOMINIO } } } });
  await prisma.goal.deleteMany({ where: { criadoPor: { email: { endsWith: DOMINIO } } } });
  await prisma.transaction.deleteMany({ where: { criadoPor: { email: { endsWith: DOMINIO } } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: DOMINIO } } });
}

async function criarUsuario(perfil: Perfil, dados: Partial<Pick<User, 'ativo' | 'nome'>> = {}): Promise<User> {
  return prisma.user.create({
    data: {
      nome: `Vitest ${RUN} ${perfil}`,
      email: `lgpd-${perfil.toLowerCase()}-${RUN}-${randomUUID().slice(0, 6)}${DOMINIO}`,
      senhaHash,
      perfil,
      ...dados,
    },
  });
}

async function logar(user: User): Promise<Agent> {
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: user.email, senha: SENHA })).status).toBe(200);
  return agent;
}

beforeAll(async () => {
  senhaHash = await bcrypt.hash(SENHA, 4);
  await limpar();
  const admin = await criarUsuario(Perfil.ADMIN);
  const secret = gerarSegredoTotp();
  await prisma.user.update({ where: { id: admin.id }, data: { mfaAtivo: true, mfaSecret: cifrarSegredo(admin.id, secret) } });
  adminAgent = await logar(admin);
  expect((await adminAgent.post('/api/auth/mfa/verify').send({ code: authenticator.generate(secret) })).status).toBe(200);
});

afterAll(async () => {
  await limparAnonimizados();
  await limpar();
  await prisma.$disconnect();
});

function semCamposSensiveis(valor: unknown): void {
  const json = JSON.stringify(valor);
  for (const campo of SENSIVEIS) expect(json).not.toContain(`"${campo}"`);
}

describe('Busca sem acentos', () => {
  it('normalizarBusca remove acentos e põe em minúsculas', () => {
    expect(normalizarBusca('Energia ELÉTRICA – Ação Ç')).toBe('energia eletrica – acao c');
  });

  it('transações: "eletrica" encontra "Energia elétrica"', async () => {
    const fin = await logar(await criarUsuario(Perfil.FINANCEIRO));
    const categoria = await prisma.category.findFirstOrThrow({ where: { tipo: TipoMovimentacao.DESPESA, ativa: true } });
    const criada = await fin.post('/api/transactions').send({
      tipo: 'DESPESA',
      valor: '12.34',
      data: '2094-03-10',
      descricao: `Energia elétrica ${RUN}`,
      categoriaId: categoria.id,
    });
    expect(criada.status).toBe(201);

    for (const busca of [`eletrica ${RUN}`, `ELETRICA ${RUN}`, `elétrica ${RUN}`]) {
      const res = await fin.get('/api/transactions').query({ busca, de: '2094-01-01', ate: '2094-12-31' });
      expect(res.status).toBe(200);
      expect(res.body.itens.map((t: { id: number }) => t.id), busca).toContain(criada.body.id);
    }
    const nada = await fin.get('/api/transactions').query({ busca: `eletronica ${RUN}`, de: '2094-01-01', ate: '2094-12-31' });
    expect(nada.body.total).toBe(0);
  });

  it('contas: descrição e fornecedor/cliente sem acento', async () => {
    const fin = await logar(await criarUsuario(Perfil.FINANCEIRO));
    const categoria = await prisma.category.findFirstOrThrow({ where: { tipo: TipoMovimentacao.DESPESA, ativa: true } });
    const criada = await fin.post('/api/accounts').send({
      tipo: 'PAGAR',
      descricao: `Conta de água ${RUN}`,
      contraparte: `Distribuição São João ${RUN}`,
      valor: '50.00',
      vencimento: '2094-05-10',
      categoriaId: categoria.id,
    });
    expect(criada.status).toBe(201);

    for (const busca of [`agua ${RUN}`, `distribuicao sao joao ${RUN}`]) {
      const res = await fin.get('/api/accounts').query({ busca });
      expect(res.status).toBe(200);
      expect(res.body.itens.map((c: { id: number }) => c.id), busca).toContain(criada.body.id);
    }
  });

  it('usuários e auditoria (Administrador)', async () => {
    const u = await criarUsuario(Perfil.GESTOR, { nome: `João Ávila ${RUN}` });
    const usuarios = await adminAgent.get('/api/users').query({ busca: `joao avila ${RUN}` });
    expect(usuarios.status).toBe(200);
    expect(usuarios.body.itens.map((x: { id: number }) => x.id)).toContain(u.id);
    semCamposSensiveis(usuarios.body);

    const log = await prisma.auditLog.create({
      data: {
        acao: AcaoAuditoria.EDICAO,
        entidade: 'Transaction',
        descricao: `Relatório de exportação ${RUN}`,
        usuarioId: u.id,
        usuarioEmail: u.email,
      },
    });
    const auditoria = await adminAgent.get('/api/audit').query({ busca: `relatorio de exportacao ${RUN}` });
    expect(auditoria.status).toBe(200);
    expect(auditoria.body.itens.map((x: { id: number }) => x.id)).toContain(log.id);
  });
});

describe('GET /api/auth/meus-dados', () => {
  it('sem sessão → 401', async () => {
    expect((await request(app).get('/api/auth/meus-dados')).status).toBe(401);
  });

  it('exporta dados cadastrais e eventos de auditoria, sem campos sensíveis, e audita a exportação', async () => {
    const user = await criarUsuario(Perfil.FINANCEIRO);
    // Dá ao usuário segredo de MFA e códigos para garantir que não vazam
    await prisma.user.update({ where: { id: user.id }, data: { mfaSecret: cifrarSegredo(user.id, gerarSegredoTotp()) } });
    await prisma.mfaRecoveryCode.createMany({
      data: gerarCodigosRecuperacao().map((c) => ({ usuarioId: user.id, codigoHash: hashCodigoRecuperacao(c) })),
    });
    const agent = await logar(user);

    const res = await agent.get('/api/auth/meus-dados').set('User-Agent', `vitest-lgpd-${RUN}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="altus-meus-dados-\d+-\d{4}-\d{2}-\d{2}\.json"$/);
    expect(res.headers['cache-control']).toBe('no-store');

    expect(res.body.titular).toMatchObject({ id: user.id, nome: user.nome, email: user.email, perfil: 'FINANCEIRO', ativo: true });
    expect(res.body.permissoes).toContain('transacoes:registrar');
    expect(res.body.registrosCriados).toEqual({ transacoes: 0, contas: 0, metas: 0, relatorios: 0 });
    const acoes = res.body.auditoria.itens.map((i: { acao: string }) => i.acao);
    expect(acoes).toContain('LOGIN');
    expect(res.body.auditoria.itens[0]).toHaveProperty('ip');
    expect(res.body.auditoria.itens[0]).not.toHaveProperty('dadosAntes');

    semCamposSensiveis(res.body);
    const db = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    const texto = JSON.stringify(res.body);
    expect(texto).not.toContain(db.senhaHash);
    expect(texto).not.toContain(db.mfaSecret as string);

    expect(await prisma.auditLog.count({ where: { usuarioId: user.id, acao: AcaoAuditoria.EXPORTACAO, entidade: 'User' } })).toBe(1);
  });
});

describe('POST /api/users/:id/anonimizar', () => {
  it('não-admin → 403', async () => {
    const alvo = await criarUsuario(Perfil.FINANCEIRO, { ativo: false });
    for (const perfil of [Perfil.GESTOR, Perfil.FINANCEIRO]) {
      const agent = await logar(await criarUsuario(perfil));
      const res = await agent.post(`/api/users/${alvo.id}/anonimizar`).send({ confirmacao: 'ANONIMIZAR' });
      expect(res.status, perfil).toBe(403);
    }
    expect((await prisma.user.findUniqueOrThrow({ where: { id: alvo.id } })).anonimizadoEm).toBeNull();
  });

  it('usuário ativo → 409 USER_ACTIVE; sem a palavra de confirmação → 400', async () => {
    const ativo = await criarUsuario(Perfil.FINANCEIRO);
    const r1 = await adminAgent.post(`/api/users/${ativo.id}/anonimizar`).send({ confirmacao: 'ANONIMIZAR' });
    expect(r1.status).toBe(409);
    expect(r1.body.error.code).toBe('USER_ACTIVE');

    const inativo = await criarUsuario(Perfil.FINANCEIRO, { ativo: false });
    expect((await adminAgent.post(`/api/users/${inativo.id}/anonimizar`).send({})).status).toBe(400);
    expect((await adminAgent.post(`/api/users/${inativo.id}/anonimizar`).send({ confirmacao: 'sim' })).status).toBe(400);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: inativo.id } })).anonimizadoEm).toBeNull();
  });

  it('desativado → anonimiza nome/e-mail, apaga MFA, mantém transações e auditoria com referência anônima', async () => {
    const alvo = await criarUsuario(Perfil.FINANCEIRO, { nome: `Maria Teste ${RUN}` });
    const emailOriginal = alvo.email;
    await prisma.user.update({ where: { id: alvo.id }, data: { mfaAtivo: true, mfaSecret: cifrarSegredo(alvo.id, gerarSegredoTotp()) } });
    await prisma.mfaRecoveryCode.createMany({
      data: gerarCodigosRecuperacao().map((c) => ({ usuarioId: alvo.id, codigoHash: hashCodigoRecuperacao(c) })),
    });

    await logar(alvo);
    const categoria = await prisma.category.findFirstOrThrow({ where: { tipo: TipoMovimentacao.DESPESA, ativa: true } });
    const tx = await prisma.transaction.create({
      data: {
        tipo: TipoMovimentacao.DESPESA,
        valor: new Prisma.Decimal('9.99'),
        data: new Date('2094-06-01T00:00:00.000Z'),
        descricao: `Lançamento da Maria ${RUN}`,
        categoriaId: categoria.id,
        criadoPorId: alvo.id,
      },
    });

    // Desativa pela API (gera log da entidade User com nome/e-mail no snapshot)
    expect((await adminAgent.post(`/api/users/${alvo.id}/desativar`)).status).toBe(200);
    anonimizados.push(alvo.id);

    const res = await adminAgent.post(`/api/users/${alvo.id}/anonimizar`).send({ confirmacao: 'ANONIMIZAR' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: alvo.id,
      nome: `Usuário anonimizado #${alvo.id}`,
      email: `anonimizado-${alvo.id}@anonimizado.invalid`,
      ativo: false,
      mfaAtivo: false,
      anonimizado: true,
    });
    semCamposSensiveis(res.body);

    const db = await prisma.user.findUniqueOrThrow({ where: { id: alvo.id } });
    expect(db.mfaSecret).toBeNull();
    expect(db.anonimizadoEm).not.toBeNull();
    expect(db.ultimoAcesso).toBeNull();
    expect(await bcrypt.compare(SENHA, db.senhaHash)).toBe(false);
    expect(await prisma.mfaRecoveryCode.count({ where: { usuarioId: alvo.id } })).toBe(0);

    const mantida = await prisma.transaction.findUniqueOrThrow({ where: { id: tx.id }, include: { criadoPor: true } });
    expect(mantida.criadoPor.nome).toBe(`Usuário anonimizado #${alvo.id}`);

    const logs = await prisma.auditLog.findMany({
      where: { OR: [{ usuarioId: alvo.id }, { entidade: 'User', entidadeId: String(alvo.id) }] },
    });
    expect(logs.length).toBeGreaterThan(0);
    const textoLogs = JSON.stringify(logs);
    expect(textoLogs).not.toContain(emailOriginal);
    expect(textoLogs).not.toContain(`Maria Teste ${RUN}`);
    for (const l of logs.filter((x) => x.usuarioId === alvo.id)) {
      expect(l.ip).toBeNull();
      expect(l.userAgent).toBeNull();
    }
    expect(await prisma.auditLog.count({ where: { usuarioEmail: emailOriginal } })).toBe(0);
    const evento = logs.find((l) => l.acao === AcaoAuditoria.ANONIMIZACAO);
    expect(evento).toBeDefined();

    expect((await request(app).post('/api/auth/login').send({ email: emailOriginal, senha: SENHA })).status).toBe(401);
    for (const acao of ['reativar', 'redefinir-senha', 'anonimizar']) {
      const r = await adminAgent.post(`/api/users/${alvo.id}/${acao}`).send({ confirmacao: 'ANONIMIZAR' });
      expect(r.status, acao).toBe(409);
      expect(r.body.error.code, acao).toBe('USER_ANONYMIZED');
    }
    const edit = await adminAgent.put(`/api/users/${alvo.id}`).send({ nome: 'Volta', email: `volta-${RUN}${DOMINIO}`, perfil: 'GESTOR' });
    expect(edit.status).toBe(409);
    expect(edit.body.error.code).toBe('USER_ANONYMIZED');
  });
});
