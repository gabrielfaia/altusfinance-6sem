import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { AcaoAuditoria, Perfil, TipoMovimentacao, type Category, type CategoryRule, type User } from '@prisma/client';
import { createApp } from '../src/server/app';
import { prisma } from '../src/server/lib/prisma';

const DOMINIO = '@vitest.altus.local';
const SENHA = 'SenhaDeTeste#2026';
const RUN = randomUUID().slice(0, 8);
const TOKEN = `zq${RUN}`;
const PREFIXO_CATEGORIA = 'Vitest ';
const PREFIXO_REGRA = 'vitestkw';

const app = createApp();
type Agent = ReturnType<typeof request.agent>;

let fin: User;
let gestor: User;
let finAgent: Agent;
let gestorAgent: Agent;
let catReceita: Category;
let catDespesa: Category;
let catDespesa2: Category;
let regraDespesa: CategoryRule;
let regraReceita: CategoryRule;

async function limpar(): Promise<void> {
  await prisma.account.deleteMany({ where: { criadoPor: { email: { endsWith: DOMINIO } } } });
  await prisma.report.deleteMany({ where: { geradoPor: { email: { endsWith: DOMINIO } } } });
  await prisma.goal.deleteMany({ where: { criadoPor: { email: { endsWith: DOMINIO } } } });
  await prisma.auditLog.deleteMany({ where: { usuarioEmail: { endsWith: DOMINIO } } });
  await prisma.transaction.deleteMany({ where: { criadoPor: { email: { endsWith: DOMINIO } } } });
  await prisma.categoryRule.deleteMany({ where: { palavraChave: { startsWith: PREFIXO_REGRA } } });
  await prisma.category.deleteMany({ where: { nome: { startsWith: PREFIXO_CATEGORIA } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: DOMINIO } } });
}

async function criarUsuario(perfil: Perfil, senhaHash: string): Promise<User> {
  return prisma.user.create({
    data: { nome: `Teste ${perfil}`, email: `tx-${perfil.toLowerCase()}-${randomUUID().slice(0, 8)}${DOMINIO}`, senhaHash, perfil },
  });
}

async function logar(user: User): Promise<Agent> {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ email: user.email, senha: SENHA });
  expect(res.status).toBe(200);
  return agent;
}

function novaTransacao(agent: Agent, dados: Record<string, unknown> = {}) {
  return agent.post('/api/transactions').send({
    tipo: 'DESPESA',
    valor: '10.00',
    data: '2026-10-01',
    descricao: `Lançamento ${TOKEN}`,
    categoriaId: catDespesa.id,
    ...dados,
  });
}

function erroDoCampo(res: request.Response, campo: string): string | undefined {
  const details = res.body?.error?.details as Array<{ campo: string; mensagem: string }> | undefined;
  return details?.find((d) => d.campo === campo)?.mensagem;
}

function ultimaAuditoria(entidade: string, entidadeId: number, acao: AcaoAuditoria) {
  return prisma.auditLog.findFirst({ where: { entidade, entidadeId: String(entidadeId), acao }, orderBy: { id: 'desc' } });
}

beforeAll(async () => {
  await limpar();
  const senhaHash = await bcrypt.hash(SENHA, 4);
  fin = await criarUsuario(Perfil.FINANCEIRO, senhaHash);
  gestor = await criarUsuario(Perfil.GESTOR, senhaHash);
  finAgent = await logar(fin);
  gestorAgent = await logar(gestor);

  catReceita = await prisma.category.create({ data: { nome: `${PREFIXO_CATEGORIA}Receita ${RUN}`, tipo: TipoMovimentacao.RECEITA } });
  catDespesa = await prisma.category.create({ data: { nome: `${PREFIXO_CATEGORIA}Despesa ${RUN}`, tipo: TipoMovimentacao.DESPESA } });
  catDespesa2 = await prisma.category.create({ data: { nome: `${PREFIXO_CATEGORIA}Despesa B ${RUN}`, tipo: TipoMovimentacao.DESPESA } });
  regraDespesa = await prisma.categoryRule.create({
    data: { palavraChave: `${PREFIXO_REGRA}${RUN}d`, categoriaId: catDespesa.id },
  });
  regraReceita = await prisma.categoryRule.create({
    data: { palavraChave: `${PREFIXO_REGRA}${RUN}r`, categoriaId: catReceita.id },
  });
});

afterAll(async () => {
  await limpar();
  await prisma.$disconnect();
});

describe('Transações: CRUD e auditoria', () => {
  it('FINANCEIRO cria transação (201) e a auditoria grava dadosDepois', async () => {
    const res = await novaTransacao(finAgent, {
      valor: '1234.56',
      data: '2026-10-27',
      descricao: `Compra ${TOKEN} manual`,
      formaPagamento: 'PIX',
      observacoes: '  nota fiscal 123  ',
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      tipo: 'DESPESA',
      valor: '1234.56',
      data: '2026-10-27',
      descricao: `Compra ${TOKEN} manual`,
      categoria: { id: catDespesa.id, nome: catDespesa.nome, tipo: 'DESPESA' },
      formaPagamento: 'PIX',
      observacoes: 'nota fiscal 123',
      regra: null,
      criadoPor: { id: fin.id },
    });

    const get = await finAgent.get(`/api/transactions/${res.body.id}`);
    expect(get.status).toBe(200);
    expect(get.body.valor).toBe('1234.56');

    const log = await ultimaAuditoria('Transaction', res.body.id, AcaoAuditoria.CRIACAO);
    expect(log).not.toBeNull();
    expect(log?.usuarioId).toBe(fin.id);
    expect(log?.descricao).toBe(`Transação #${res.body.id}`);
    expect(log?.dadosAntes).toBeNull();
    expect(log?.dadosDepois).toMatchObject({ valor: '1234.56', data: '2026-10-27', categoriaId: catDespesa.id });
  });

  it('valida valor (> 0, formato), data e descrição no servidor', async () => {
    const zero = await novaTransacao(finAgent, { valor: '0' });
    expect(zero.status).toBe(400);
    expect(erroDoCampo(zero, 'valor')).toBe('Informe um valor maior que zero.');

    const negativo = await novaTransacao(finAgent, { valor: -10 });
    expect(erroDoCampo(negativo, 'valor')).toBe('Informe um valor maior que zero.');

    const semValor = await novaTransacao(finAgent, { valor: undefined });
    expect(erroDoCampo(semValor, 'valor')).toBe('Informe um valor maior que zero.');

    for (const valor of ['abc', '10.999', '1,50', '1e3', '9999999999999.00']) {
      const r = await novaTransacao(finAgent, { valor });
      expect(r.status, `valor ${valor}`).toBe(400);
      expect(erroDoCampo(r, 'valor')).toBeDefined();
    }

    for (const data of ['2026-02-30', '30/10/2026', '1999-12-31', '']) {
      const r = await novaTransacao(finAgent, { data });
      expect(r.status, `data ${data}`).toBe(400);
      expect(erroDoCampo(r, 'data')).toBe('Informe uma data válida.');
    }

    const semDescricao = await novaTransacao(finAgent, { descricao: '   ' });
    expect(erroDoCampo(semDescricao, 'descricao')).toBe('Informe a descrição.');

    const longa = await novaTransacao(finAgent, { descricao: 'x'.repeat(256) });
    expect(longa.status).toBe(400);
    expect(erroDoCampo(longa, 'descricao')).toBeDefined();

    // Categoria de receita numa despesa
    const tipoErrado = await novaTransacao(finAgent, { categoriaId: catReceita.id });
    expect(tipoErrado.status).toBe(400);
    expect(erroDoCampo(tipoErrado, 'categoriaId')).toBeDefined();

    // Valor numérico com 2 casas é aceito
    const numero = await novaTransacao(finAgent, { valor: 99.9 });
    expect(numero.status).toBe(201);
    expect(numero.body.valor).toBe('99.90');
  });

  it('edita (PUT) e audita EDICAO com antes e depois', async () => {
    const criada = await novaTransacao(finAgent, { valor: '200.00', descricao: `Editar ${TOKEN}` });
    const id: number = criada.body.id;

    const res = await finAgent.put(`/api/transactions/${id}`).send({
      tipo: 'DESPESA',
      valor: '250.75',
      data: '2026-10-02',
      descricao: `Editada ${TOKEN}`,
      categoriaId: catDespesa2.id,
      formaPagamento: 'BOLETO',
      observacoes: null,
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id, valor: '250.75', data: '2026-10-02', categoria: { id: catDespesa2.id }, formaPagamento: 'BOLETO' });

    const log = await ultimaAuditoria('Transaction', id, AcaoAuditoria.EDICAO);
    expect(log?.dadosAntes).toMatchObject({ valor: '200.00', descricao: `Editar ${TOKEN}`, categoriaId: catDespesa.id });
    expect(log?.dadosDepois).toMatchObject({ valor: '250.75', descricao: `Editada ${TOKEN}`, categoriaId: catDespesa2.id });

    expect((await finAgent.put('/api/transactions/999999999').send({ ...res.body, categoriaId: catDespesa.id })).status).toBe(404);
  });

  it('exclusão lógica: some da listagem e do GET, audita EXCLUSAO e o registro continua no banco', async () => {
    const descricao = `Excluir ${TOKEN} ${randomUUID().slice(0, 6)}`;
    const criada = await novaTransacao(finAgent, { descricao });
    const id: number = criada.body.id;

    const antes = await finAgent.get('/api/transactions').query({ busca: descricao });
    expect(antes.body.total).toBe(1);

    expect((await finAgent.delete(`/api/transactions/${id}`)).status).toBe(204);

    const depois = await finAgent.get('/api/transactions').query({ busca: descricao });
    expect(depois.body.total).toBe(0);
    expect(depois.body.itens).toEqual([]);
    expect((await finAgent.get(`/api/transactions/${id}`)).status).toBe(404);
    expect((await finAgent.delete(`/api/transactions/${id}`)).status).toBe(404);
    expect((await finAgent.put(`/api/transactions/${id}`).send({ tipo: 'DESPESA', valor: '1.00', data: '2026-10-01', descricao })).status).toBe(404);

    const db = await prisma.transaction.findUniqueOrThrow({ where: { id } });
    expect(db.excluidoEm).not.toBeNull();

    const log = await ultimaAuditoria('Transaction', id, AcaoAuditoria.EXCLUSAO);
    expect(log?.dadosAntes).toMatchObject({ id, excluidoEm: null });
    expect((log?.dadosDepois as { excluidoEm: string | null }).excluidoEm).not.toBeNull();
  });

  it('id inválido → 400', async () => {
    expect((await finAgent.get('/api/transactions/abc')).status).toBe(400);
  });
});

describe('Transações: permissões', () => {
  it('GESTOR consulta, mas não cria, edita, exclui nem pede sugestão (403)', async () => {
    const criada = await novaTransacao(finAgent, { descricao: `Gestor ${TOKEN}` });
    const id: number = criada.body.id;

    expect((await gestorAgent.get('/api/transactions')).status).toBe(200);
    expect((await gestorAgent.get(`/api/transactions/${id}`)).status).toBe(200);

    const post = await novaTransacao(gestorAgent);
    expect(post.status).toBe(403);
    expect(post.body.error.code).toBe('FORBIDDEN');
    expect((await gestorAgent.put(`/api/transactions/${id}`).send({})).status).toBe(403);
    expect((await gestorAgent.delete(`/api/transactions/${id}`)).status).toBe(403);
    expect((await gestorAgent.get('/api/transactions/suggest-category').query({ descricao: 'x', tipo: 'DESPESA' })).status).toBe(403);

    expect(await prisma.auditLog.count({ where: { usuarioId: gestor.id, entidade: 'Transaction' } })).toBe(0);
  });

  it('sem sessão → 401', async () => {
    expect((await request(app).post('/api/transactions').send({})).status).toBe(401);
    expect((await request(app).get('/api/categories')).status).toBe(401);
  });
});

describe('Transações: filtros, totais, paginação e ordenação', () => {
  const FT = `ftk${randomUUID().slice(0, 8)}`;
  const ids: Record<'a' | 'b' | 'c', number> = { a: 0, b: 0, c: 0 };

  beforeAll(async () => {
    const a = await novaTransacao(finAgent, {
      tipo: 'RECEITA', valor: '100.00', data: '2026-03-10', descricao: `Filtro ${FT} alfa`, categoriaId: catReceita.id, formaPagamento: 'PIX',
    });
    const b = await novaTransacao(finAgent, {
      tipo: 'RECEITA', valor: '50.50', data: '2026-03-20', descricao: `Filtro ${FT} beta`, categoriaId: catReceita.id, formaPagamento: 'BOLETO',
    });
    const c = await novaTransacao(finAgent, {
      tipo: 'DESPESA', valor: '30.25', data: '2026-04-05', descricao: `Filtro ${FT} gama`, categoriaId: catDespesa.id, formaPagamento: 'PIX',
    });
    for (const r of [a, b, c]) expect(r.status).toBe(201);
    ids.a = a.body.id;
    ids.b = b.body.id;
    ids.c = c.body.id;
  });

  const listar = (query: Record<string, string | number>) => finAgent.get('/api/transactions').query({ busca: FT, ...query });

  it('busca por descrição (sem diferenciar maiúsculas) e totais do filtro', async () => {
    const res = await listar({ busca: FT.toUpperCase() });
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(3);
    expect(res.body.totais).toEqual({ receitas: '150.50', despesas: '30.25', saldo: '120.25' });
    expect(res.body.itens.map((t: { id: number }) => t.id)).toEqual([ids.c, ids.b, ids.a]);
  });

  it('filtra por tipo, período, categoria e forma de pagamento', async () => {
    const despesas = await listar({ tipo: 'DESPESA' });
    expect(despesas.body.total).toBe(1);
    expect(despesas.body.totais).toEqual({ receitas: '0.00', despesas: '30.25', saldo: '-30.25' });

    const periodo = await listar({ de: '2026-03-15', ate: '2026-04-30' });
    expect(periodo.body.itens.map((t: { id: number }) => t.id).sort()).toEqual([ids.b, ids.c].sort());

    expect((await listar({ categoriaId: catReceita.id })).body.total).toBe(2);
    expect((await listar({ formaPagamento: 'PIX' })).body.total).toBe(2);
  });

  it('pagina e ordena no servidor', async () => {
    const p1 = await listar({ porPagina: 2, pagina: 1, ordenarPor: 'valor', ordem: 'asc' });
    expect(p1.body).toMatchObject({ pagina: 1, porPagina: 2, total: 3, totalPaginas: 2 });
    expect(p1.body.itens.map((t: { valor: string }) => t.valor)).toEqual(['30.25', '50.50']);
    expect(p1.body.totais.receitas).toBe('150.50');

    const p2 = await listar({ porPagina: 2, pagina: 2, ordenarPor: 'valor', ordem: 'asc' });
    expect(p2.body.itens.map((t: { valor: string }) => t.valor)).toEqual(['100.00']);
  });

  it('busca por valor em formato brasileiro', async () => {
    const res = await finAgent.get('/api/transactions').query({ busca: '50,50', de: '2026-03-20', ate: '2026-03-20' });
    expect(res.body.itens.map((t: { id: number }) => t.id)).toContain(ids.b);
  });

  it('rejeita filtros inválidos', async () => {
    expect((await listar({ de: '2026-05-01', ate: '2026-04-01' })).status).toBe(400);
    expect((await listar({ porPagina: 1000 })).status).toBe(400);
    expect((await listar({ tipo: 'OUTRO' })).status).toBe(400);
    expect((await listar({ ordenarPor: 'senhaHash' })).status).toBe(400);
  });
});

describe('Categorização automática', () => {
  it('sugere categoria + regra, sem diferenciar maiúsculas/acentos e respeitando o tipo', async () => {
    const descricao = `Pagamento ${regraDespesa.palavraChave.toUpperCase()} referente a outubro`;
    const res = await finAgent.get('/api/transactions/suggest-category').query({ descricao, tipo: 'DESPESA' });
    expect(res.status).toBe(200);
    expect(res.body.sugestao).toEqual({
      categoria: { id: catDespesa.id, nome: catDespesa.nome, tipo: 'DESPESA' },
      regra: { id: regraDespesa.id, palavraChave: regraDespesa.palavraChave },
    });

    const receita = await finAgent.get('/api/transactions/suggest-category').query({ descricao, tipo: 'RECEITA' });
    expect(receita.body.sugestao).toBeNull();

    const vazia = await finAgent.get('/api/transactions/suggest-category').query({ descricao: '', tipo: 'DESPESA' });
    expect(vazia.body.sugestao).toBeNull();
  });

  it('POST sem categoria aplica a regra e grava regraId', async () => {
    const res = await novaTransacao(finAgent, {
      tipo: 'RECEITA',
      categoriaId: undefined,
      descricao: `Recebimento ${regraReceita.palavraChave} ${TOKEN}`,
    });
    expect(res.status).toBe(201);
    expect(res.body.categoria.id).toBe(catReceita.id);
    expect(res.body.regra).toEqual({ id: regraReceita.id, palavraChave: regraReceita.palavraChave });

    const db = await prisma.transaction.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(db.regraId).toBe(regraReceita.id);
  });

  it('categoria igual à sugerida grava regraId; categoria diferente é manual (regraId null)', async () => {
    const descricao = `Conta ${regraDespesa.palavraChave} ${TOKEN}`;
    const igual = await novaTransacao(finAgent, { descricao, categoriaId: catDespesa.id });
    expect(igual.body.regra?.id).toBe(regraDespesa.id);

    const diferente = await novaTransacao(finAgent, { descricao, categoriaId: catDespesa2.id });
    expect(diferente.status).toBe(201);
    expect(diferente.body.regra).toBeNull();
    expect((await prisma.transaction.findUniqueOrThrow({ where: { id: diferente.body.id } })).regraId).toBeNull();
  });

  it('POST sem categoria e sem regra aplicável → 400 no campo categoriaId', async () => {
    const res = await novaTransacao(finAgent, { categoriaId: null, descricao: `Sem regra ${TOKEN} qwxyz` });
    expect(res.status).toBe(400);
    expect(erroDoCampo(res, 'categoriaId')).toBeDefined();
  });
});

describe('Categorias e regras', () => {
  it('todos os perfis listam; GESTOR não gerencia (403)', async () => {
    const res = await gestorAgent.get('/api/categories');
    expect(res.status).toBe(200);
    const nossa = res.body.itens.find((c: { id: number }) => c.id === catDespesa.id);
    expect(nossa).toMatchObject({ nome: catDespesa.nome, tipo: 'DESPESA', ativa: true });
    expect(nossa.regras).toEqual([{ id: regraDespesa.id, palavraChave: regraDespesa.palavraChave, prioridade: 0 }]);

    expect((await gestorAgent.post('/api/categories').send({ nome: `${PREFIXO_CATEGORIA}X`, tipo: 'DESPESA' })).status).toBe(403);
    expect((await gestorAgent.put(`/api/categories/${catDespesa.id}`).send({ ativa: false })).status).toBe(403);
    expect((await gestorAgent.delete(`/api/categories/${catDespesa.id}`)).status).toBe(403);
    expect((await gestorAgent.post(`/api/categories/${catDespesa.id}/rules`).send({ palavraChave: 'abcde' })).status).toBe(403);
  });

  it('cria categoria (audita) e recusa nome duplicado no mesmo tipo (409)', async () => {
    const nome = `${PREFIXO_CATEGORIA}Nova ${RUN}`;
    const res = await finAgent.post('/api/categories').send({ nome, tipo: 'DESPESA' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ nome, tipo: 'DESPESA', ativa: true, totalTransacoes: 0, regras: [] });

    const log = await ultimaAuditoria('Category', res.body.id, AcaoAuditoria.CRIACAO);
    expect(log?.dadosDepois).toMatchObject({ nome, tipo: 'DESPESA' });

    const dup = await finAgent.post('/api/categories').send({ nome: nome.toUpperCase(), tipo: 'DESPESA' });
    expect(dup.status).toBe(409);

    expect((await finAgent.post('/api/categories').send({ nome, tipo: 'RECEITA' })).status).toBe(201);
    expect((await finAgent.post('/api/categories').send({ nome: 'x', tipo: 'RECEITA' })).status).toBe(400);
  });

  it('regras: cria (normalizada), recusa duplicada, lista e exclui', async () => {
    const cat = await finAgent.post('/api/categories').send({ nome: `${PREFIXO_CATEGORIA}Regras ${RUN}`, tipo: 'DESPESA' });
    const catId: number = cat.body.id;

    const criada = await finAgent.post(`/api/categories/${catId}/rules`).send({ palavraChave: `  ${PREFIXO_REGRA.toUpperCase()}${RUN}Ção  `, prioridade: 5 });
    expect(criada.status).toBe(201);
    expect(criada.body).toMatchObject({ palavraChave: `${PREFIXO_REGRA}${RUN}cao`, prioridade: 5 });

    const dup = await finAgent.post(`/api/categories/${catId}/rules`).send({ palavraChave: `${PREFIXO_REGRA}${RUN}cao` });
    expect(dup.status).toBe(409);
    expect((await finAgent.post(`/api/categories/${catId}/rules`).send({ palavraChave: 'ab' })).status).toBe(400);

    const lista = await finAgent.get(`/api/categories/${catId}/rules`);
    expect(lista.body.itens).toHaveLength(1);

    const sug = await finAgent
      .get('/api/transactions/suggest-category')
      .query({ descricao: `Serviço ${PREFIXO_REGRA}${RUN}ção`, tipo: 'DESPESA' });
    expect(sug.body.sugestao?.categoria.id).toBe(catId);

    expect((await finAgent.delete(`/api/categories/${catId}/rules/${criada.body.id}`)).status).toBe(204);
    expect((await finAgent.get(`/api/categories/${catId}/rules`)).body.itens).toHaveLength(0);
    expect(await ultimaAuditoria('CategoryRule', criada.body.id, AcaoAuditoria.EXCLUSAO)).not.toBeNull();
  });

  it('categoria em uso: DELETE → 409 com mensagem clara; desativar funciona e é auditado', async () => {
    const cat = await finAgent.post('/api/categories').send({ nome: `${PREFIXO_CATEGORIA}Em uso ${RUN}`, tipo: 'DESPESA' });
    const catId: number = cat.body.id;
    expect((await novaTransacao(finAgent, { categoriaId: catId, descricao: `Uso ${TOKEN}` })).status).toBe(201);

    const del = await finAgent.delete(`/api/categories/${catId}`);
    expect(del.status).toBe(409);
    expect(del.body.error.code).toBe('CATEGORY_IN_USE');
    expect(del.body.error.message).toMatch(/não pode ser excluída/);
    expect(del.body.error.details).toMatchObject({ transacoes: 1, podeDesativar: true });
    expect(await prisma.category.findUnique({ where: { id: catId } })).not.toBeNull();

    const off = await finAgent.put(`/api/categories/${catId}`).send({ ativa: false });
    expect(off.status).toBe(200);
    expect(off.body.ativa).toBe(false);
    const log = await ultimaAuditoria('Category', catId, AcaoAuditoria.DESATIVACAO);
    expect(log?.dadosAntes).toMatchObject({ ativa: true });
    expect(log?.dadosDepois).toMatchObject({ ativa: false });

    const ativas = await finAgent.get('/api/categories');
    expect(ativas.body.itens.some((c: { id: number }) => c.id === catId)).toBe(false);
    const todas = await finAgent.get('/api/categories').query({ incluirInativas: 'true' });
    expect(todas.body.itens.some((c: { id: number }) => c.id === catId)).toBe(true);

    const nova = await novaTransacao(finAgent, { categoriaId: catId });
    expect(nova.status).toBe(400);
    expect(erroDoCampo(nova, 'categoriaId')).toMatch(/desativada/);
  });

  it('exclui categoria sem vínculos (204) e audita', async () => {
    const cat = await finAgent.post('/api/categories').send({ nome: `${PREFIXO_CATEGORIA}Livre ${RUN}`, tipo: 'RECEITA' });
    const catId: number = cat.body.id;
    expect((await finAgent.delete(`/api/categories/${catId}`)).status).toBe(204);
    expect(await prisma.category.findUnique({ where: { id: catId } })).toBeNull();
    const log = await ultimaAuditoria('Category', catId, AcaoAuditoria.EXCLUSAO);
    expect(log?.dadosAntes).toMatchObject({ nome: `${PREFIXO_CATEGORIA}Livre ${RUN}` });
    expect((await finAgent.delete(`/api/categories/${catId}`)).status).toBe(404);
  });
});
