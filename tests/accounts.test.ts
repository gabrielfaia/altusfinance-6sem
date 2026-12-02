import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { authenticator } from 'otplib';
import { AcaoAuditoria, Perfil, TipoMovimentacao, type Category, type User } from '@prisma/client';
import { createApp } from '../src/server/app';
import { prisma } from '../src/server/lib/prisma';
import { hojeData, hojeIso, proximoVencimento, somarDias } from '../src/server/lib/datas';
import { cifrarSegredo, gerarSegredoTotp } from '../src/server/modules/auth/mfa';

const DOMINIO = '@vitest.altus.local';
const SENHA = 'SenhaDeTeste#2026';
const RUN = randomUUID().slice(0, 8);
const TOKEN = `cq${RUN}`;
const PREFIXO_CATEGORIA = 'Vitest ';

const app = createApp();
type Agent = ReturnType<typeof request.agent>;

let fin: User;
let finAgent: Agent;
let gestorAgent: Agent;
let adminAgent: Agent;
let catDespesa: Category;
let catReceita: Category;
let catInativa: Category;

/** Data de calendário relativa a hoje (America/Sao_Paulo) → "AAAA-MM-DD". */
function dia(offset: number): string {
  return somarDias(hojeData(), offset).toISOString().slice(0, 10);
}

async function limpar(): Promise<void> {
  await prisma.account.deleteMany({ where: { criadoPor: { email: { endsWith: DOMINIO } } } });
  await prisma.report.deleteMany({ where: { geradoPor: { email: { endsWith: DOMINIO } } } });
  await prisma.goal.deleteMany({ where: { criadoPor: { email: { endsWith: DOMINIO } } } });
  await prisma.auditLog.deleteMany({ where: { usuarioEmail: { endsWith: DOMINIO } } });
  await prisma.transaction.deleteMany({ where: { criadoPor: { email: { endsWith: DOMINIO } } } });
  await prisma.category.deleteMany({ where: { nome: { startsWith: `${PREFIXO_CATEGORIA}Conta ` } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: DOMINIO } } });
}

async function criarUsuario(perfil: Perfil, senhaHash: string): Promise<User> {
  return prisma.user.create({
    data: { nome: `Teste ${perfil}`, email: `ac-${perfil.toLowerCase()}-${randomUUID().slice(0, 8)}${DOMINIO}`, senhaHash, perfil },
  });
}

async function logar(user: User): Promise<Agent> {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ email: user.email, senha: SENHA });
  expect(res.status).toBe(200);
  return agent;
}

function novaConta(agent: Agent, dados: Record<string, unknown> = {}) {
  return agent.post('/api/accounts').send({
    tipo: 'PAGAR',
    descricao: `Conta ${TOKEN}`,
    contraparte: `Fornecedor ${TOKEN}`,
    valor: '100.00',
    vencimento: dia(10),
    categoriaId: catDespesa.id,
    ...dados,
  });
}

async function criarConta(dados: Record<string, unknown> = {}): Promise<{ id: number } & Record<string, unknown>> {
  const res = await novaConta(finAgent, dados);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
}

function baixar(id: number, dados: Record<string, unknown> = {}) {
  return finAgent.post(`/api/accounts/${id}/baixar`).send({ dataPagamento: hojeIso(), valorPago: '100.00', ...dados });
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
  const gestor = await criarUsuario(Perfil.GESTOR, senhaHash);
  finAgent = await logar(fin);
  gestorAgent = await logar(gestor);

  // Administrador (precisa de MFA para ter sessão completa)
  const admin = await criarUsuario(Perfil.ADMIN, senhaHash);
  const secret = gerarSegredoTotp();
  await prisma.user.update({ where: { id: admin.id }, data: { mfaAtivo: true, mfaSecret: cifrarSegredo(admin.id, secret) } });
  adminAgent = request.agent(app);
  expect((await adminAgent.post('/api/auth/login').send({ email: admin.email, senha: SENHA })).status).toBe(200);
  expect((await adminAgent.post('/api/auth/mfa/verify').send({ code: authenticator.generate(secret) })).status).toBe(200);

  catDespesa = await prisma.category.create({ data: { nome: `${PREFIXO_CATEGORIA}Conta Despesa ${RUN}`, tipo: TipoMovimentacao.DESPESA } });
  catReceita = await prisma.category.create({ data: { nome: `${PREFIXO_CATEGORIA}Conta Receita ${RUN}`, tipo: TipoMovimentacao.RECEITA } });
  catInativa = await prisma.category.create({
    data: { nome: `${PREFIXO_CATEGORIA}Conta Inativa ${RUN}`, tipo: TipoMovimentacao.DESPESA, ativa: false },
  });
});

afterAll(async () => {
  await limpar();
  await prisma.$disconnect();
});

describe('Datas e recorrência (funções puras)', () => {
  const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
  const iso = (x: Date) => x.toISOString().slice(0, 10);

  it('trata fim de mês e volta ao dia original da série', () => {
    expect(iso(proximoVencimento(d('2026-01-31'), 'MENSAL', 31))).toBe('2026-02-28');
    expect(iso(proximoVencimento(d('2026-02-28'), 'MENSAL', 31))).toBe('2026-03-31');
    expect(iso(proximoVencimento(d('2026-03-31'), 'MENSAL', 31))).toBe('2026-04-30');
    expect(iso(proximoVencimento(d('2028-01-31'), 'MENSAL', 31))).toBe('2028-02-29'); // bissexto
    expect(iso(proximoVencimento(d('2026-12-15'), 'MENSAL'))).toBe('2027-01-15');
    expect(iso(proximoVencimento(d('2026-11-30'), 'TRIMESTRAL', 30))).toBe('2027-02-28');
    expect(iso(proximoVencimento(d('2028-02-29'), 'ANUAL', 29))).toBe('2029-02-28');
    expect(iso(proximoVencimento(d('2026-12-29'), 'SEMANAL'))).toBe('2027-01-05');
  });

  it('"hoje" é o dia civil de São Paulo, não o de UTC', () => {
    // 02:30 UTC de 10/11 = 23:30 de 09/11 em Brasília (UTC−3)
    expect(hojeIso(new Date('2026-11-10T02:30:00.000Z'))).toBe('2026-11-09');
    expect(hojeIso(new Date('2026-11-10T03:30:00.000Z'))).toBe('2026-11-10');
  });
});

describe('Contas: CRUD, validação e auditoria', () => {
  it('FINANCEIRO cria conta (201), consulta, edita e exclui logicamente, com auditoria', async () => {
    const res = await novaConta(finAgent, {
      descricao: `Aluguel ${TOKEN}`,
      contraparte: '  Imobiliária Porto  ',
      valor: '6500.00',
      vencimento: dia(10),
      observacoes: '  contrato 12  ',
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      tipo: 'PAGAR',
      descricao: `Aluguel ${TOKEN}`,
      contraparte: 'Imobiliária Porto',
      valor: '6500.00',
      vencimento: dia(10),
      status: 'PENDENTE',
      diasParaVencer: 10,
      categoria: { id: catDespesa.id, tipo: 'DESPESA' },
      recorrente: false,
      periodicidade: null,
      observacoes: 'contrato 12',
      pagamento: null,
      criadoPor: { id: fin.id },
    });
    const id: number = res.body.id;

    const log = await ultimaAuditoria('Account', id, AcaoAuditoria.CRIACAO);
    expect(log?.usuarioId).toBe(fin.id);
    expect(log?.dadosDepois).toMatchObject({ valor: '6500.00', vencimento: dia(10), status: 'PENDENTE' });

    expect((await finAgent.get(`/api/accounts/${id}`)).body.valor).toBe('6500.00');

    const put = await finAgent.put(`/api/accounts/${id}`).send({
      tipo: 'PAGAR',
      descricao: `Aluguel ${TOKEN}`,
      contraparte: 'Imobiliária Porto',
      valor: '6600.00',
      vencimento: dia(11),
      categoriaId: catDespesa.id,
      recorrente: true,
      periodicidade: 'MENSAL',
    });
    expect(put.status).toBe(200);
    expect(put.body).toMatchObject({ valor: '6600.00', vencimento: dia(11), recorrente: true, periodicidade: 'MENSAL', observacoes: null });
    const edicao = await ultimaAuditoria('Account', id, AcaoAuditoria.EDICAO);
    expect(edicao?.dadosAntes).toMatchObject({ valor: '6500.00' });
    expect(edicao?.dadosDepois).toMatchObject({ valor: '6600.00', periodicidade: 'MENSAL' });

    expect((await finAgent.delete(`/api/accounts/${id}`)).status).toBe(204);
    expect((await finAgent.get(`/api/accounts/${id}`)).status).toBe(404);
    expect((await finAgent.delete(`/api/accounts/${id}`)).status).toBe(404);
    expect((await prisma.account.findUniqueOrThrow({ where: { id } })).excluidoEm).not.toBeNull();
    expect(await ultimaAuditoria('Account', id, AcaoAuditoria.EXCLUSAO)).not.toBeNull();

    expect((await finAgent.get('/api/accounts/abc')).status).toBe(400);
  });

  it('valida campos obrigatórios, valor, data, categoria (tipo e situação) e periodicidade', async () => {
    expect(erroDoCampo(await novaConta(finAgent, { descricao: '  ' }), 'descricao')).toBe('Informe a descrição.');
    expect(erroDoCampo(await novaConta(finAgent, { contraparte: '' }), 'contraparte')).toBe('Informe o fornecedor ou cliente.');
    expect(erroDoCampo(await novaConta(finAgent, { valor: '0' }), 'valor')).toBe('Informe um valor maior que zero.');
    expect(erroDoCampo(await novaConta(finAgent, { valor: '10.999' }), 'valor')).toBeDefined();
    expect(erroDoCampo(await novaConta(finAgent, { vencimento: '2026-02-30' }), 'vencimento')).toBeDefined();
    expect(erroDoCampo(await novaConta(finAgent, { categoriaId: undefined }), 'categoriaId')).toBe('Selecione uma categoria.');
    expect(erroDoCampo(await novaConta(finAgent, { tipo: 'OUTRO' }), 'tipo')).toBeDefined();

    const errada = await novaConta(finAgent, { categoriaId: catReceita.id });
    expect(errada.status).toBe(400);
    expect(erroDoCampo(errada, 'categoriaId')).toMatch(/despesa/);
    expect((await novaConta(finAgent, { tipo: 'RECEBER', categoriaId: catDespesa.id })).status).toBe(400);

    expect(erroDoCampo(await novaConta(finAgent, { categoriaId: catInativa.id }), 'categoriaId')).toMatch(/desativada/);
    expect(erroDoCampo(await novaConta(finAgent, { recorrente: true }), 'periodicidade')).toBe('Selecione a periodicidade.');

    const semRecorrencia = await novaConta(finAgent, { periodicidade: 'MENSAL', recorrente: false });
    expect(semRecorrencia.status).toBe(201);
    expect(semRecorrencia.body.periodicidade).toBeNull();
  });
});

describe('Contas: permissões', () => {
  it('GESTOR não acessa o módulo (403); ADMIN acessa; sem sessão → 401', async () => {
    const conta = await criarConta({ descricao: `Permissao ${TOKEN}` });
    for (const res of [
      await gestorAgent.get('/api/accounts'),
      await gestorAgent.get('/api/accounts/alertas'),
      await gestorAgent.get(`/api/accounts/${conta.id}`),
      await novaConta(gestorAgent),
      await gestorAgent.post(`/api/accounts/${conta.id}/baixar`).send({}),
      await gestorAgent.delete(`/api/accounts/${conta.id}`),
    ]) {
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    }
    expect((await adminAgent.get('/api/accounts')).status).toBe(200);
    expect((await adminAgent.get('/api/accounts/alertas')).status).toBe(200);
    expect((await request(app).get('/api/accounts')).status).toBe(401);
  });
});

describe('Contas: status vencido calculado na leitura', () => {
  it('não paga com vencimento < hoje → VENCIDO; vence hoje → PENDENTE; filtros por status', async () => {
    const tk = `st${randomUUID().slice(0, 6)}`;
    const vencida = await criarConta({ descricao: `Vencida ${tk}`, vencimento: dia(-1) });
    const hoje = await criarConta({ descricao: `Hoje ${tk}`, vencimento: dia(0) });
    expect(vencida).toMatchObject({ status: 'VENCIDO', diasParaVencer: -1 });
    expect(hoje).toMatchObject({ status: 'PENDENTE', diasParaVencer: 0 });

    // O banco guarda PENDENTE: o status "vencido" não depende de rotina agendada
    expect((await prisma.account.findUniqueOrThrow({ where: { id: vencida.id } })).status).toBe('PENDENTE');

    const ids = async (status?: string) =>
      (await finAgent.get('/api/accounts').query({ busca: tk, ...(status ? { status } : {}) })).body.itens.map((c: { id: number }) => c.id);
    expect(await ids('VENCIDO')).toEqual([vencida.id]);
    expect(await ids('PENDENTE')).toEqual([hoje.id]);
    expect(await ids('ABERTO')).toEqual([vencida.id, hoje.id]);
    expect(await ids('PAGO')).toEqual([]);
    expect((await finAgent.get('/api/accounts').query({ status: 'OUTRO' })).status).toBe(400);
  });
});

describe('Contas: baixa e estorno', () => {
  it('baixa de conta a pagar cria DESPESA com a categoria e o valor pago, vincula e audita', async () => {
    const conta = await criarConta({ descricao: `Baixa ${TOKEN}`, contraparte: 'Telecom Brasil', valor: '150.00', vencimento: dia(-3) });

    const futura = await baixar(conta.id, { dataPagamento: dia(1) });
    expect(futura.status).toBe(400);
    expect(erroDoCampo(futura, 'dataPagamento')).toMatch(/futura/);
    expect(erroDoCampo(await baixar(conta.id, { valorPago: '0' }), 'valorPago')).toBe('Informe um valor maior que zero.');

    const res = await baixar(conta.id, { valorPago: '155.50', formaPagamento: 'PIX' });
    expect(res.status).toBe(200);
    expect(res.body.proximaOcorrencia).toBeNull();
    expect(res.body.conta).toMatchObject({
      id: conta.id,
      status: 'PAGO',
      diasParaVencer: null,
      pagamento: { data: hojeIso(), valor: '155.50', formaPagamento: 'PIX' },
    });
    const transacaoId: number = res.body.conta.pagamento.transacaoId;
    expect(transacaoId).toBeGreaterThan(0);

    const tx = await finAgent.get(`/api/transactions/${transacaoId}`);
    expect(tx.status).toBe(200);
    expect(tx.body).toMatchObject({
      tipo: 'DESPESA',
      valor: '155.50',
      data: hojeIso(),
      descricao: `Baixa ${TOKEN} – Telecom Brasil`,
      categoria: { id: catDespesa.id },
      formaPagamento: 'PIX',
      conta: { id: conta.id, tipo: 'PAGAR' },
      criadoPor: { id: fin.id },
    });

    const logBaixa = await ultimaAuditoria('Account', conta.id, AcaoAuditoria.BAIXA);
    expect(logBaixa?.dadosAntes).toMatchObject({ status: 'PENDENTE', transacaoId: null });
    expect(logBaixa?.dadosDepois).toMatchObject({ status: 'PAGO', transacaoId, pagoEm: hojeIso(), valorPago: '155.50' });
    expect((await ultimaAuditoria('Transaction', transacaoId, AcaoAuditoria.CRIACAO))?.dadosDepois).toMatchObject({
      valor: '155.50',
      contaId: conta.id,
    });

    const dup = await baixar(conta.id);
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('ACCOUNT_ALREADY_PAID');
    expect(await prisma.transaction.count({ where: { contaOrigem: { is: { id: conta.id } } } })).toBe(1);

    const putTx = await finAgent.put(`/api/transactions/${transacaoId}`).send({ ...tx.body, categoriaId: catDespesa.id, valor: '1.00' });
    expect(putTx.status).toBe(409);
    expect(putTx.body.error.code).toBe('TRANSACTION_FROM_ACCOUNT');
    expect((await finAgent.delete(`/api/transactions/${transacaoId}`)).status).toBe(409);

    const corpo = {
      tipo: 'PAGAR',
      descricao: `Baixa ${TOKEN}`,
      contraparte: 'Telecom Brasil',
      valor: '150.00',
      vencimento: dia(-3),
      categoriaId: catDespesa.id,
      recorrente: false,
    };
    const mudaValor = await finAgent.put(`/api/accounts/${conta.id}`).send({ ...corpo, valor: '999.00' });
    expect(mudaValor.status).toBe(409);
    expect(mudaValor.body.error.code).toBe('ACCOUNT_PAID');
    const obs = await finAgent.put(`/api/accounts/${conta.id}`).send({ ...corpo, observacoes: 'Pago com atraso' });
    expect(obs.status).toBe(200);
    expect(obs.body).toMatchObject({ status: 'PAGO', observacoes: 'Pago com atraso' });
    const del = await finAgent.delete(`/api/accounts/${conta.id}`);
    expect(del.status).toBe(409);
    expect(del.body.error.code).toBe('ACCOUNT_PAID');
  });

  it('baixa de conta a receber cria RECEITA', async () => {
    const conta = await criarConta({ tipo: 'RECEBER', descricao: `Receber ${TOKEN}`, categoriaId: catReceita.id, valor: '320.00' });
    const res = await baixar(conta.id, { valorPago: '320.00', formaPagamento: 'BOLETO' });
    expect(res.status).toBe(200);
    const tx = await prisma.transaction.findUniqueOrThrow({ where: { id: res.body.conta.pagamento.transacaoId } });
    expect(tx.tipo).toBe('RECEITA');
    expect(tx.categoriaId).toBe(catReceita.id);
    expect(tx.valor.toFixed(2)).toBe('320.00');
  });

  it('estorno exclui logicamente a transação, volta a conta para em aberto e permite nova baixa', async () => {
    const conta = await criarConta({ descricao: `Estorno ${TOKEN}`, vencimento: dia(-2) });
    const baixa = await baixar(conta.id);
    const transacaoId: number = baixa.body.conta.pagamento.transacaoId;

    const res = await finAgent.post(`/api/accounts/${conta.id}/estornar`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'VENCIDO', pagamento: null, diasParaVencer: -2 });

    const tx = await prisma.transaction.findUniqueOrThrow({ where: { id: transacaoId } });
    expect(tx.excluidoEm).not.toBeNull();
    expect((await finAgent.get(`/api/transactions/${transacaoId}`)).status).toBe(404);
    const db = await prisma.account.findUniqueOrThrow({ where: { id: conta.id } });
    expect(db).toMatchObject({ status: 'PENDENTE', transacaoId: null, pagoEm: null });

    const log = await ultimaAuditoria('Account', conta.id, AcaoAuditoria.ESTORNO);
    expect(log?.dadosAntes).toMatchObject({ status: 'PAGO', transacaoId });
    expect(log?.dadosDepois).toMatchObject({ status: 'PENDENTE', transacaoId: null });
    expect(await ultimaAuditoria('Transaction', transacaoId, AcaoAuditoria.EXCLUSAO)).not.toBeNull();

    const deNovo = await finAgent.post(`/api/accounts/${conta.id}/estornar`);
    expect(deNovo.status).toBe(409);
    expect(deNovo.body.error.code).toBe('ACCOUNT_NOT_PAID');

    const nova = await baixar(conta.id);
    expect(nova.status).toBe(200);
    expect(nova.body.conta.pagamento.transacaoId).not.toBe(transacaoId);
  });
});

describe('Contas: recorrência', () => {
  it('baixa de conta mensal gera a próxima (31 → 28/02 → 31/03) sem duplicar', async () => {
    const conta = await criarConta({
      descricao: `Recorrente ${TOKEN}`,
      valor: '389.90',
      vencimento: '2027-01-31',
      recorrente: true,
      periodicidade: 'MENSAL',
      observacoes: 'débito automático',
    });

    const b1 = await baixar(conta.id, { valorPago: '389.90' });
    expect(b1.status).toBe(200);
    const proxima = b1.body.proximaOcorrencia;
    expect(proxima).toMatchObject({
      tipo: 'PAGAR',
      descricao: `Recorrente ${TOKEN}`,
      valor: '389.90',
      vencimento: '2027-02-28',
      status: 'PENDENTE',
      recorrente: true,
      periodicidade: 'MENSAL',
      observacoes: 'débito automático',
      recorrenciaOrigemId: conta.id,
      categoria: { id: catDespesa.id },
    });
    expect(b1.body.conta.proximaOcorrencia).toEqual({ id: proxima.id, vencimento: '2027-02-28' });
    expect(await ultimaAuditoria('Account', proxima.id, AcaoAuditoria.CRIACAO)).not.toBeNull();

    expect((await finAgent.post(`/api/accounts/${conta.id}/estornar`)).status).toBe(200);
    const b2 = await baixar(conta.id, { valorPago: '389.90' });
    expect(b2.status).toBe(200);
    expect(b2.body.proximaOcorrencia).toBeNull();
    expect(await prisma.account.count({ where: { recorrenciaOrigemId: conta.id } })).toBe(1);

    // A série volta ao dia 31 em março
    const b3 = await baixar(proxima.id, { valorPago: '389.90' });
    expect(b3.body.proximaOcorrencia.vencimento).toBe('2027-03-31');
  });

  it('conta não recorrente não gera próxima ocorrência', async () => {
    const conta = await criarConta({ descricao: `Avulsa ${TOKEN}` });
    expect((await baixar(conta.id)).body.proximaOcorrencia).toBeNull();
    expect(await prisma.account.count({ where: { recorrenciaOrigemId: conta.id } })).toBe(0);
  });
});

describe('Contas: alertas de vencimento', () => {
  it('lista vencidas e as que vencem nos próximos N dias (padrão 3)', async () => {
    const antes = (await finAgent.get('/api/accounts/alertas')).body;
    expect(antes.dias).toBe(3);
    expect(antes.hoje).toBe(hojeIso());

    const vencida = await criarConta({ descricao: `Alerta vencida ${TOKEN}`, valor: '10.00', vencimento: dia(-2) });
    const proxima = await criarConta({ tipo: 'RECEBER', categoriaId: catReceita.id, descricao: `Alerta 2d ${TOKEN}`, valor: '20.00', vencimento: dia(2) });
    const longe = await criarConta({ descricao: `Alerta 10d ${TOKEN}`, valor: '30.00', vencimento: dia(10) });
    const paga = await criarConta({ descricao: `Alerta paga ${TOKEN}`, valor: '40.00', vencimento: dia(-1) });
    await baixar(paga.id);

    const res = await finAgent.get('/api/accounts/alertas');
    expect(res.status).toBe(200);
    const depois = res.body;
    expect(depois.vencidas.quantidade).toBe(antes.vencidas.quantidade + 1);
    expect(Number(depois.vencidas.valor)).toBeCloseTo(Number(antes.vencidas.valor) + 10, 2);
    expect(depois.aVencer.quantidade).toBe(antes.aVencer.quantidade + 1);
    expect(depois.total).toBe(depois.vencidas.quantidade + depois.aVencer.quantidade);

    const idsVencidas = depois.vencidas.itens.map((c: { id: number }) => c.id);
    const idsAVencer = depois.aVencer.itens.map((c: { id: number }) => c.id);
    expect(idsVencidas).toContain(vencida.id);
    expect(idsVencidas).not.toContain(paga.id);
    expect(idsAVencer).toContain(proxima.id);
    expect(idsAVencer).not.toContain(longe.id);
    expect(depois.aVencer.itens.find((c: { id: number }) => c.id === proxima.id)).toMatchObject({
      tipo: 'RECEBER',
      diasParaVencer: 2,
      valor: '20.00',
    });

    const quinze = await finAgent.get('/api/accounts/alertas').query({ dias: 15 });
    expect(quinze.body.aVencer.itens.map((c: { id: number }) => c.id)).toContain(longe.id);
    expect((await finAgent.get('/api/accounts/alertas').query({ dias: -1 })).status).toBe(400);
  });
});

describe('Contas: listagem, resumo, ordenação e paginação', () => {
  const RT = `rs${randomUUID().slice(0, 8)}`;
  const ids = { vencida: 0, em3: 0, em30: 0, paga: 0, receber: 0 };

  beforeAll(async () => {
    ids.vencida = (await criarConta({ descricao: `Resumo ${RT} vencida`, valor: '100.00', vencimento: dia(-5) })).id;
    ids.em3 = (await criarConta({ descricao: `Resumo ${RT} 3 dias`, valor: '200.00', vencimento: dia(3) })).id;
    ids.em30 = (await criarConta({ descricao: `Resumo ${RT} 30 dias`, valor: '300.00', vencimento: dia(30), contraparte: `Fornecedor ${RT} Alfa` })).id;
    ids.paga = (await criarConta({ descricao: `Resumo ${RT} paga`, valor: '400.00', vencimento: dia(-1) })).id;
    expect((await baixar(ids.paga, { valorPago: '410.00' })).status).toBe(200);
    ids.receber = (await criarConta({ tipo: 'RECEBER', categoriaId: catReceita.id, descricao: `Resumo ${RT} receber`, valor: '50.00', vencimento: dia(1) })).id;
  });

  const listar = (query: Record<string, string | number>) => finAgent.get('/api/accounts').query({ busca: RT, ...query });

  it('resumo do filtro: em aberto, vencidas, a vencer em 7 dias e pagas (valor efetivamente pago)', async () => {
    const res = await listar({ tipo: 'PAGAR' });
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(4);
    expect(res.body.hoje).toBe(hojeIso());
    expect(res.body.resumo).toEqual({
      emAberto: { quantidade: 3, valor: '600.00' },
      vencidas: { quantidade: 1, valor: '100.00' },
      aVencer7Dias: { quantidade: 1, valor: '200.00' },
      pagas: { quantidade: 1, valor: '410.00' },
    });

    expect(res.body.itens.map((c: { id: number }) => c.id)).toEqual([ids.vencida, ids.em3, ids.em30, ids.paga]);

    const pagas = await listar({ tipo: 'PAGAR', status: 'PAGO' });
    expect(pagas.body.itens.map((c: { id: number }) => c.id)).toEqual([ids.paga]);
    expect(pagas.body.resumo.emAberto.valor).toBe('600.00');

    const receber = await listar({ tipo: 'RECEBER' });
    expect(receber.body.total).toBe(1);
    expect(receber.body.resumo.aVencer7Dias).toEqual({ quantidade: 1, valor: '50.00' });
  });

  it('período de vencimento, busca por fornecedor e valor, categoria, paginação e ordenação', async () => {
    const periodo = await listar({ tipo: 'PAGAR', de: dia(0), ate: dia(7) });
    expect(periodo.body.itens.map((c: { id: number }) => c.id)).toEqual([ids.em3]);
    expect(periodo.body.resumo.emAberto).toEqual({ quantidade: 1, valor: '200.00' });
    expect(periodo.body.resumo.pagas).toEqual({ quantidade: 1, valor: '410.00' });

    const fornecedor = await finAgent.get('/api/accounts').query({ busca: `Fornecedor ${RT} Alfa` });
    expect(fornecedor.body.itens.map((c: { id: number }) => c.id)).toEqual([ids.em30]);

    const porValor = await finAgent.get('/api/accounts').query({ busca: '300,00', de: dia(30), ate: dia(30) });
    expect(porValor.body.itens.map((c: { id: number }) => c.id)).toContain(ids.em30);

    expect((await listar({ categoriaId: catReceita.id })).body.total).toBe(1);

    const p1 = await listar({ tipo: 'PAGAR', porPagina: 3, pagina: 1, ordenarPor: 'valor', ordem: 'desc' });
    expect(p1.body).toMatchObject({ total: 4, totalPaginas: 2, porPagina: 3 });
    expect(p1.body.itens.map((c: { valor: string }) => c.valor)).toEqual(['400.00', '300.00', '200.00']);
    const p2 = await listar({ tipo: 'PAGAR', porPagina: 3, pagina: 2, ordenarPor: 'valor', ordem: 'desc' });
    expect(p2.body.itens.map((c: { valor: string }) => c.valor)).toEqual(['100.00']);

    expect((await listar({ de: dia(5), ate: dia(1) })).status).toBe(400);
    expect((await listar({ ordenarPor: 'criadoPorId' })).status).toBe(400);
    expect((await listar({ porPagina: 500 })).status).toBe(400);
  });
});
