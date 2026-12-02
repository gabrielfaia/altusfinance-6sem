import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { authenticator } from 'otplib';
import { AcaoAuditoria, Perfil, type User } from '@prisma/client';
import { createApp } from '../src/server/app';
import { prisma } from '../src/server/lib/prisma';
import { cifrarSegredo, gerarCodigosRecuperacao, gerarSegredoTotp, hashCodigoRecuperacao } from '../src/server/modules/auth/mfa';
import { atualizarUsuario, desativarUsuario } from '../src/server/modules/users/users.service';
import type { AuthUser } from '../src/server/types/express';

const DOMINIO = '@vitest.altus.local';
const SENHA = 'SenhaDeTeste#2026';
const RUN = randomUUID().slice(0, 8);

const app = createApp();
type Agent = ReturnType<typeof request.agent>;

let senhaHash = '';
let admin: User;
let adminAgent: Agent;

const SENSIVEIS = ['senhaHash', 'mfaSecret', 'mfaUltimoPasso', 'sessaoVersao', 'codigosRecuperacao', 'codigoHash'];

async function limpar(): Promise<void> {
  await prisma.account.deleteMany({ where: { criadoPor: { email: { endsWith: DOMINIO } } } });
  await prisma.report.deleteMany({ where: { geradoPor: { email: { endsWith: DOMINIO } } } });
  await prisma.goal.deleteMany({ where: { criadoPor: { email: { endsWith: DOMINIO } } } });
  await prisma.auditLog.deleteMany({ where: { usuarioEmail: { endsWith: DOMINIO } } });
  await prisma.transaction.deleteMany({ where: { criadoPor: { email: { endsWith: DOMINIO } } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: DOMINIO } } });
}

function emailNovo(prefixo: string): string {
  return `${prefixo}-${RUN}-${randomUUID().slice(0, 6)}${DOMINIO}`;
}

async function criarUsuario(perfil: Perfil, dados: Partial<Pick<User, 'ativo' | 'nome'>> = {}): Promise<User> {
  return prisma.user.create({
    data: { nome: `Vitest ${RUN} ${perfil}`, email: emailNovo(`us-${perfil.toLowerCase()}`), senhaHash, perfil, ...dados },
  });
}

async function criarAdminComMfa(): Promise<{ user: User; secret: string }> {
  const user = await criarUsuario(Perfil.ADMIN);
  const secret = gerarSegredoTotp();
  await prisma.user.update({ where: { id: user.id }, data: { mfaAtivo: true, mfaSecret: cifrarSegredo(user.id, secret) } });
  await prisma.mfaRecoveryCode.createMany({
    data: gerarCodigosRecuperacao().map((c) => ({ usuarioId: user.id, codigoHash: hashCodigoRecuperacao(c) })),
  });
  return { user: await prisma.user.findUniqueOrThrow({ where: { id: user.id } }), secret };
}

async function logarAdmin(user: User, secret: string): Promise<Agent> {
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: user.email, senha: SENHA })).status).toBe(200);
  const ok = await agent.post('/api/auth/mfa/verify').send({ code: authenticator.generate(secret) });
  expect(ok.status).toBe(200);
  return agent;
}

function setCookies(res: request.Response): string[] {
  const raw: unknown = res.headers['set-cookie'];
  if (Array.isArray(raw)) return raw.map(String);
  return typeof raw === 'string' ? [raw] : [];
}

/** "altus_session=…" (só nome=valor), para reenviar um cookie antigo com .set('Cookie', …). */
function cookieSessao(res: request.Response): string {
  const c = setCookies(res).find((s) => s.startsWith('altus_session=') && !s.startsWith('altus_session=;'));
  if (!c) throw new Error('resposta sem cookie de sessão');
  return c.split(';')[0];
}

async function loginCookie(email: string, senha = SENHA): Promise<string> {
  const res = await request(app).post('/api/auth/login').send({ email, senha });
  expect(res.status).toBe(200);
  return cookieSessao(res);
}

function me(cookie: string) {
  return request(app).get('/api/auth/me').set('Cookie', cookie);
}

function ultimaAuditoria(entidadeId: number, acao: AcaoAuditoria) {
  return prisma.auditLog.findFirst({ where: { entidade: 'User', entidadeId: String(entidadeId), acao }, orderBy: { id: 'desc' } });
}

function semCamposSensiveis(valor: unknown): void {
  const json = JSON.stringify(valor);
  for (const campo of SENSIVEIS) expect(json).not.toContain(`"${campo}"`);
}

function autorDe(u: User): AuthUser {
  return { id: u.id, nome: u.nome, email: u.email, perfil: u.perfil, mfaAtivo: u.mfaAtivo, trocarSenha: false };
}

beforeAll(async () => {
  await limpar();
  senhaHash = await bcrypt.hash(SENHA, 4);
  const a = await criarAdminComMfa();
  admin = a.user;
  adminAgent = await logarAdmin(a.user, a.secret);
});

afterAll(async () => {
  await limpar();
  await prisma.$disconnect();
});

describe('Usuários: CRUD', () => {
  it('cadastra com senha temporária devolvida uma vez, e-mail em minúsculas, sem campos sensíveis, auditado', async () => {
    const email = emailNovo('novo');
    const res = await adminAgent.post('/api/users').send({ nome: `  Vitest   ${RUN} Novo `, email: email.toUpperCase(), perfil: 'FINANCEIRO' });
    expect(res.status).toBe(201);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.usuario).toMatchObject({
      nome: `Vitest ${RUN} Novo`,
      email,
      perfil: 'FINANCEIRO',
      ativo: true,
      mfaAtivo: false,
      trocarSenha: true,
      bloqueado: false,
      ultimoAcesso: null,
    });
    const senhaTemporaria: string = res.body.senhaTemporaria;
    expect(senhaTemporaria).toHaveLength(14);
    expect(senhaTemporaria).toMatch(/[A-Za-z]/);
    expect(senhaTemporaria).toMatch(/\d/);
    semCamposSensiveis(res.body);

    const db = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(db.trocarSenha).toBe(true);
    expect(await bcrypt.compare(senhaTemporaria, db.senhaHash)).toBe(true);

    const get = await adminAgent.get(`/api/users/${db.id}`);
    expect(get.status).toBe(200);
    expect(get.body).not.toHaveProperty('senhaTemporaria');
    semCamposSensiveis(get.body);

    const log = await ultimaAuditoria(db.id, AcaoAuditoria.CRIACAO);
    expect(log?.usuarioId).toBe(admin.id);
    expect(log?.descricao).toBe(`Vitest ${RUN} Novo`);
    expect(log?.dadosDepois).toMatchObject({ email, perfil: 'FINANCEIRO', ativo: true });
    semCamposSensiveis(log);
    expect(JSON.stringify(log)).not.toContain(senhaTemporaria);
  });

  it('edita nome e e-mail (EDICAO com antes/depois) sem derrubar a sessão do usuário', async () => {
    const u = await criarUsuario(Perfil.GESTOR);
    const sessao = await loginCookie(u.email);
    const novoEmail = emailNovo('editado');

    const res = await adminAgent.put(`/api/users/${u.id}`).send({ nome: `Vitest ${RUN} Editado`, email: novoEmail, perfil: 'GESTOR' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ nome: `Vitest ${RUN} Editado`, email: novoEmail, perfil: 'GESTOR' });
    semCamposSensiveis(res.body);

    const log = await ultimaAuditoria(u.id, AcaoAuditoria.EDICAO);
    expect(log?.dadosAntes).toMatchObject({ nome: u.nome, email: u.email });
    expect(log?.dadosDepois).toMatchObject({ nome: `Vitest ${RUN} Editado`, email: novoEmail });

    expect((await me(sessao)).status).toBe(200);
  });

  it('lista com busca, filtros de perfil/situação e paginação; nunca devolve campos sensíveis', async () => {
    const tag = `lst${randomUUID().slice(0, 6)}`;
    await criarUsuario(Perfil.FINANCEIRO, { nome: `Vitest ${tag} A` });
    await criarUsuario(Perfil.GESTOR, { nome: `Vitest ${tag} B` });
    await criarUsuario(Perfil.FINANCEIRO, { nome: `Vitest ${tag} C`, ativo: false });

    const todos = await adminAgent.get('/api/users').query({ busca: tag });
    expect(todos.status).toBe(200);
    expect(todos.body.total).toBe(3);
    expect(todos.body.itens.map((u: { ativo: boolean }) => u.ativo)).toEqual([true, true, false]);
    semCamposSensiveis(todos.body);

    const fin = await adminAgent.get('/api/users').query({ busca: tag, perfil: 'FINANCEIRO' });
    expect(fin.body.total).toBe(2);

    const inativos = await adminAgent.get('/api/users').query({ busca: tag, status: 'inativo' });
    expect(inativos.body.total).toBe(1);
    expect(inativos.body.itens[0].nome).toBe(`Vitest ${tag} C`);

    const pag = await adminAgent.get('/api/users').query({ busca: tag, porPagina: 2, pagina: 2 });
    expect(pag.body).toMatchObject({ pagina: 2, porPagina: 2, total: 3, totalPaginas: 2 });
    expect(pag.body.itens).toHaveLength(1);

    expect((await adminAgent.get('/api/users').query({ status: 'talvez' })).status).toBe(400);
  });

  it('e-mail duplicado (ignorando maiúsculas) → 409 EMAIL_IN_USE, no cadastro e na edição', async () => {
    const existente = await criarUsuario(Perfil.FINANCEIRO);
    const dup = await adminAgent.post('/api/users').send({ nome: 'Vitest Dup', email: existente.email.toUpperCase(), perfil: 'GESTOR' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('EMAIL_IN_USE');
    expect(dup.body.error.details).toEqual([{ campo: 'email', mensagem: 'Já existe um usuário com este e-mail.' }]);

    const outro = await criarUsuario(Perfil.GESTOR);
    const edit = await adminAgent.put(`/api/users/${outro.id}`).send({ nome: outro.nome, email: existente.email, perfil: 'GESTOR' });
    expect(edit.status).toBe(409);
    expect(edit.body.error.code).toBe('EMAIL_IN_USE');
  });

  it('valida o corpo (400 com details por campo) e responde 404 para id inexistente', async () => {
    const res = await adminAgent.post('/api/users').send({ nome: 'A', email: 'nao-e-email', perfil: 'DONO' });
    expect(res.status).toBe(400);
    const campos = (res.body.error.details as Array<{ campo: string }>).map((d) => d.campo);
    expect(campos).toEqual(expect.arrayContaining(['nome', 'email', 'perfil']));

    expect((await adminAgent.get('/api/users/999999999')).status).toBe(404);
    expect((await adminAgent.get('/api/users/abc')).status).toBe(400);
  });
});

describe('Usuários: RBAC e regras de segurança', () => {
  it('perfis diferentes de ADMIN recebem 403 em /api/users e /api/audit', async () => {
    for (const perfil of [Perfil.GESTOR, Perfil.FINANCEIRO]) {
      const u = await criarUsuario(perfil);
      const c = await loginCookie(u.email);
      expect((await request(app).get('/api/users').set('Cookie', c)).status).toBe(403);
      expect((await request(app).post('/api/users').set('Cookie', c).send({ nome: 'X', email: emailNovo('x'), perfil: 'ADMIN' })).status).toBe(403);
      expect((await request(app).post(`/api/users/${u.id}/desbloquear`).set('Cookie', c)).status).toBe(403);
      expect((await request(app).get('/api/audit').set('Cookie', c)).status).toBe(403);
    }
    expect((await request(app).get('/api/users')).status).toBe(401);
  });

  it('o administrador não desativa a si mesmo nem altera o próprio perfil', async () => {
    const desativar = await adminAgent.post(`/api/users/${admin.id}/desativar`);
    expect(desativar.status).toBe(409);
    expect(desativar.body.error.code).toBe('SELF_ACTION_NOT_ALLOWED');

    const rebaixar = await adminAgent.put(`/api/users/${admin.id}`).send({ nome: admin.nome, email: admin.email, perfil: 'GESTOR' });
    expect(rebaixar.status).toBe(409);
    expect(rebaixar.body.error.code).toBe('SELF_ACTION_NOT_ALLOWED');

    const db = await prisma.user.findUniqueOrThrow({ where: { id: admin.id } });
    expect(db.ativo).toBe(true);
    expect(db.perfil).toBe(Perfil.ADMIN);
    expect((await adminAgent.get('/api/auth/me')).status).toBe(200);
  });

  it('desativa outro administrador quando ainda resta um ADMIN ativo', async () => {
    const outro = await criarUsuario(Perfil.ADMIN);
    const res = await adminAgent.post(`/api/users/${outro.id}/desativar`);
    expect(res.status).toBe(200);
    expect(res.body.ativo).toBe(false);
  });

  it('o sistema nunca fica sem nenhum ADMIN ativo (409 LAST_ADMIN)', async () => {
    const autor = await criarUsuario(Perfil.ADMIN);
    const alvo = await criarUsuario(Perfil.ADMIN);
    const ctx = { ip: null, userAgent: null };

    // "alvo" é o único ADMIN ativo (os demais ficam desativados só durante o teste)
    const outros = await prisma.user.findMany({
      where: { perfil: Perfil.ADMIN, ativo: true, id: { not: alvo.id } },
      select: { id: true },
    });
    const ids = outros.map((o) => o.id);
    await prisma.user.updateMany({ where: { id: { in: ids } }, data: { ativo: false } });
    try {
      await expect(desativarUsuario(alvo.id, autorDe(autor), ctx)).rejects.toMatchObject({ statusCode: 409, code: 'LAST_ADMIN' });
      await expect(
        atualizarUsuario(alvo.id, { nome: alvo.nome, email: alvo.email, perfil: Perfil.FINANCEIRO }, autorDe(autor), ctx),
      ).rejects.toMatchObject({ statusCode: 409, code: 'LAST_ADMIN' });
    } finally {
      await prisma.user.updateMany({ where: { id: { in: ids } }, data: { ativo: true } });
    }

    const db = await prisma.user.findUniqueOrThrow({ where: { id: alvo.id } });
    expect(db.ativo).toBe(true);
    expect(db.perfil).toBe(Perfil.ADMIN);
  });
});

describe('Usuários: revogação de sessão', () => {
  it('desativar derruba a sessão; reativar não ressuscita o cookie antigo', async () => {
    const u = await criarUsuario(Perfil.FINANCEIRO);
    const antigo = await loginCookie(u.email);
    expect((await me(antigo)).status).toBe(200);

    const des = await adminAgent.post(`/api/users/${u.id}/desativar`);
    expect(des.status).toBe(200);
    expect(des.body.ativo).toBe(false);
    expect((await me(antigo)).status).toBe(401);

    const login = await request(app).post('/api/auth/login').send({ email: u.email, senha: SENHA });
    expect(login.status).toBe(403);
    expect(login.body.error.code).toBe('USER_INACTIVE');

    const re = await adminAgent.post(`/api/users/${u.id}/reativar`);
    expect(re.status).toBe(200);
    expect(re.body.ativo).toBe(true);
    expect((await me(antigo)).status).toBe(401);
    expect((await me(await loginCookie(u.email))).status).toBe(200);

    expect((await ultimaAuditoria(u.id, AcaoAuditoria.DESATIVACAO))?.dadosDepois).toMatchObject({ ativo: false });
    expect((await ultimaAuditoria(u.id, AcaoAuditoria.REATIVACAO))?.dadosDepois).toMatchObject({ ativo: true });
  });

  it('trocar o perfil derruba a sessão e audita ALTERACAO_PERFIL', async () => {
    const u = await criarUsuario(Perfil.FINANCEIRO);
    const antigo = await loginCookie(u.email);

    const res = await adminAgent.put(`/api/users/${u.id}`).send({ nome: u.nome, email: u.email, perfil: 'GESTOR' });
    expect(res.status).toBe(200);
    expect(res.body.perfil).toBe('GESTOR');
    expect((await me(antigo)).status).toBe(401);

    const novo = await me(await loginCookie(u.email));
    expect(novo.body.user.perfil).toBe('GESTOR');
    expect(novo.body.user.permissoes).not.toContain('transacoes:registrar');

    const log = await ultimaAuditoria(u.id, AcaoAuditoria.ALTERACAO_PERFIL);
    expect(log?.dadosAntes).toMatchObject({ perfil: 'FINANCEIRO' });
    expect(log?.dadosDepois).toMatchObject({ perfil: 'GESTOR' });
  });

  it('redefinir senha: nova senha temporária, sessão derrubada, senha antiga recusada e troca obrigatória', async () => {
    const u = await criarUsuario(Perfil.FINANCEIRO);
    const antigo = await loginCookie(u.email);

    const res = await adminAgent.post(`/api/users/${u.id}/redefinir-senha`);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const temporaria: string = res.body.senhaTemporaria;
    expect(temporaria).toHaveLength(14);
    expect(res.body.usuario.trocarSenha).toBe(true);
    semCamposSensiveis(res.body);

    expect((await me(antigo)).status).toBe(401);
    const velha = await request(app).post('/api/auth/login').send({ email: u.email, senha: SENHA });
    expect(velha.status).toBe(401);

    const agent = request.agent(app);
    const login = await agent.post('/api/auth/login').send({ email: u.email, senha: temporaria });
    expect(login.status).toBe(200);
    expect(login.body.user.trocarSenha).toBe(true);
    const sessaoTemporaria = cookieSessao(login);

    const bloqueada = await agent.get('/api/transactions');
    expect(bloqueada.status).toBe(403);
    expect(bloqueada.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
    expect((await agent.get('/api/auth/me')).status).toBe(200);

    const atualErrada = await agent.post('/api/auth/trocar-senha').send({ senhaAtual: 'errada', novaSenha: 'NovaSenhaForte2026' });
    expect(atualErrada.status).toBe(400);
    expect(atualErrada.body.error.details).toEqual([{ campo: 'senhaAtual', mensagem: 'Senha atual incorreta.' }]);

    for (const fraca of ['curta1', 'somenteletrasaqui', '12345678901234']) {
      const r = await agent.post('/api/auth/trocar-senha').send({ senhaAtual: temporaria, novaSenha: fraca });
      expect(r.status).toBe(400);
      expect(r.body.error.details[0].campo).toBe('novaSenha');
    }

    const igual = await agent.post('/api/auth/trocar-senha').send({ senhaAtual: temporaria, novaSenha: temporaria });
    expect(igual.status).toBe(400);

    const ok = await agent.post('/api/auth/trocar-senha').send({ senhaAtual: temporaria, novaSenha: 'NovaSenhaForte2026' });
    expect(ok.status).toBe(200);
    expect(ok.body.user.trocarSenha).toBe(false);

    expect((await agent.get('/api/transactions')).status).toBe(200);
    expect((await me(sessaoTemporaria)).status).toBe(401);
    expect((await request(app).post('/api/auth/login').send({ email: u.email, senha: 'NovaSenhaForte2026' })).status).toBe(200);

    const redefinida = await ultimaAuditoria(u.id, AcaoAuditoria.SENHA_REDEFINIDA);
    expect(redefinida?.usuarioId).toBe(admin.id);
    expect(redefinida?.dadosDepois).toMatchObject({ trocarSenha: true });
    expect(await ultimaAuditoria(u.id, AcaoAuditoria.SENHA_ALTERADA)).not.toBeNull();
    const logs = await prisma.auditLog.findMany({ where: { entidade: 'User', entidadeId: String(u.id) } });
    const json = JSON.stringify(logs);
    expect(json).not.toContain(temporaria);
    expect(json).not.toContain('NovaSenhaForte2026');
    semCamposSensiveis(logs);
  });

  it('o administrador não redefine a própria senha pela gestão de usuários', async () => {
    const res = await adminAgent.post(`/api/users/${admin.id}/redefinir-senha`);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SELF_ACTION_NOT_ALLOWED');
  });
});

describe('Usuários: desbloqueio e reset de MFA', () => {
  it('desbloquear zera tentativas e bloqueio; o usuário volta a entrar', async () => {
    const u = await criarUsuario(Perfil.GESTOR);
    await prisma.user.update({
      where: { id: u.id },
      data: { tentativasFalhas: 3, bloqueadoAte: new Date(Date.now() + 10 * 60_000) },
    });
    expect((await request(app).post('/api/auth/login').send({ email: u.email, senha: SENHA })).status).toBe(423);

    const antes = await adminAgent.get(`/api/users/${u.id}`);
    expect(antes.body.bloqueado).toBe(true);
    expect(antes.body.bloqueadoAte).not.toBeNull();

    const res = await adminAgent.post(`/api/users/${u.id}/desbloquear`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ bloqueado: false, bloqueadoAte: null, tentativasFalhas: 0 });

    const db = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(db.bloqueadoAte).toBeNull();
    expect(db.tentativasFalhas).toBe(0);
    expect((await request(app).post('/api/auth/login').send({ email: u.email, senha: SENHA })).status).toBe(200);

    const log = await ultimaAuditoria(u.id, AcaoAuditoria.DESBLOQUEIO);
    expect(log?.dadosAntes).toMatchObject({ tentativasFalhas: 3 });
    expect(log?.dadosDepois).toMatchObject({ tentativasFalhas: 0, bloqueadoAte: null });
  });

  it('resetar MFA apaga segredo e códigos, derruba a sessão e exige novo cadastro no login', async () => {
    const { user: outro, secret } = await criarAdminComMfa();
    const agentOutro = await logarAdmin(outro, secret);
    expect((await agentOutro.get('/api/auth/me')).status).toBe(200);

    const res = await adminAgent.post(`/api/users/${outro.id}/resetar-mfa`);
    expect(res.status).toBe(200);
    expect(res.body.mfaAtivo).toBe(false);
    semCamposSensiveis(res.body);

    const db = await prisma.user.findUniqueOrThrow({ where: { id: outro.id } });
    expect(db.mfaSecret).toBeNull();
    expect(db.mfaAtivo).toBe(false);
    expect(await prisma.mfaRecoveryCode.count({ where: { usuarioId: outro.id } })).toBe(0);

    expect((await agentOutro.get('/api/auth/me')).status).toBe(401);
    const login = await request(app).post('/api/auth/login').send({ email: outro.email, senha: SENHA });
    expect(login.body).toEqual({ mfaRequired: true, mfaSetupRequired: true });

    const log = await ultimaAuditoria(outro.id, AcaoAuditoria.MFA_RESETADO);
    expect(log?.dadosAntes).toMatchObject({ mfaAtivo: true });
    expect(log?.dadosDepois).toMatchObject({ mfaAtivo: false });
    semCamposSensiveis(log);

    const denovo = await adminAgent.post(`/api/users/${outro.id}/resetar-mfa`);
    expect(denovo.status).toBe(409);
    expect(denovo.body.error.code).toBe('MFA_NOT_CONFIGURED');

    const proprio = await adminAgent.post(`/api/users/${admin.id}/resetar-mfa`);
    expect(proprio.status).toBe(409);
    expect(proprio.body.error.code).toBe('SELF_ACTION_NOT_ALLOWED');
  });
});

describe('Auditoria: consulta', () => {
  it('filtra por entidade, ação, usuário, período e busca, em ordem decrescente de data', async () => {
    const nome = `Vitest ${RUN} Auditado ${randomUUID().slice(0, 4)}`;
    const criado = await adminAgent.post('/api/users').send({ nome, email: emailNovo('aud'), perfil: 'FINANCEIRO' });
    expect(criado.status).toBe(201);
    const id: number = criado.body.usuario.id;
    const u = criado.body.usuario as { email: string };
    expect((await adminAgent.put(`/api/users/${id}`).send({ nome, email: u.email, perfil: 'GESTOR' })).status).toBe(200);

    const lista = await adminAgent.get('/api/audit').query({ entidade: 'User', busca: nome });
    expect(lista.status).toBe(200);
    expect(lista.body.total).toBe(2);
    const [primeiro, segundo] = lista.body.itens;
    expect(primeiro.acao).toBe('ALTERACAO_PERFIL');
    expect(segundo.acao).toBe('CRIACAO');
    expect(new Date(primeiro.criadoEm).getTime()).toBeGreaterThanOrEqual(new Date(segundo.criadoEm).getTime());
    expect(primeiro.usuario).toEqual({ id: admin.id, nome: admin.nome });
    expect(primeiro.alteracoes).toEqual([{ campo: 'perfil', antes: 'FINANCEIRO', depois: 'GESTOR' }]);
    expect(primeiro).not.toHaveProperty('dadosAntes');
    expect(primeiro).not.toHaveProperty('ip');

    const soCriacao = await adminAgent.get('/api/audit').query({ busca: nome, acao: 'CRIACAO' });
    expect(soCriacao.body.total).toBe(1);

    const doAdmin = await adminAgent.get('/api/audit').query({ usuarioId: admin.id, busca: nome });
    expect(doAdmin.body.total).toBe(2);
    const deOutro = await adminAgent.get('/api/audit').query({ usuarioId: id, busca: nome });
    expect(deOutro.body.total).toBe(0);

    const agora = Date.now();
    const noPeriodo = await adminAgent
      .get('/api/audit')
      .query({ busca: nome, de: new Date(agora - 3_600_000).toISOString(), ate: new Date(agora + 3_600_000).toISOString() });
    expect(noPeriodo.body.total).toBe(2);
    const futuro = await adminAgent.get('/api/audit').query({ busca: nome, de: new Date(agora + 3_600_000).toISOString() });
    expect(futuro.body.total).toBe(0);

    const porId = await adminAgent.get('/api/audit').query({ entidade: 'User', busca: `#${id}` });
    expect(porId.body.total).toBeGreaterThanOrEqual(2);

    const pag = await adminAgent.get('/api/audit').query({ busca: nome, porPagina: 1, pagina: 2 });
    expect(pag.body).toMatchObject({ pagina: 2, porPagina: 1, total: 2, totalPaginas: 2 });
    expect(pag.body.itens[0].acao).toBe('CRIACAO');

    const det = await adminAgent.get(`/api/audit/${primeiro.id}`);
    expect(det.status).toBe(200);
    expect(det.body.dadosAntes).toMatchObject({ perfil: 'FINANCEIRO' });
    expect(det.body.dadosDepois).toMatchObject({ perfil: 'GESTOR' });
    expect(det.body).toHaveProperty('ip');
    semCamposSensiveis(det.body);
  });

  it('valida os filtros e responde 404 para log inexistente', async () => {
    expect((await adminAgent.get('/api/audit').query({ acao: 'APAGAR' })).status).toBe(400);
    expect((await adminAgent.get('/api/audit').query({ de: '29/10/2026' })).status).toBe(400);
    const invertido = await adminAgent
      .get('/api/audit')
      .query({ de: '2026-10-30T00:00:00.000Z', ate: '2026-10-01T00:00:00.000Z' });
    expect(invertido.status).toBe(400);
    expect((await adminAgent.get('/api/audit/999999999')).status).toBe(404);
  });

  it('não existe rota de escrita: POST/PUT/PATCH/DELETE → 404 e nenhum log muda', async () => {
    const log = await prisma.auditLog.findFirstOrThrow({ where: { usuarioId: admin.id }, orderBy: { id: 'desc' } });
    const total = await prisma.auditLog.count();

    expect((await adminAgent.post('/api/audit').send({ acao: 'LOGIN', entidade: 'Auth' })).status).toBe(404);
    expect((await adminAgent.put(`/api/audit/${log.id}`).send({ descricao: 'alterado' })).status).toBe(404);
    expect((await adminAgent.patch(`/api/audit/${log.id}`).send({ descricao: 'alterado' })).status).toBe(404);
    expect((await adminAgent.delete(`/api/audit/${log.id}`)).status).toBe(404);
    expect((await adminAgent.delete('/api/audit')).status).toBe(404);

    expect(await prisma.auditLog.count()).toBe(total);
    expect(await prisma.auditLog.findUniqueOrThrow({ where: { id: log.id } })).toEqual(log);
  });
});
