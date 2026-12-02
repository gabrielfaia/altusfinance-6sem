import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { authenticator } from 'otplib';
import { Perfil, Prisma, StatusConta, TipoConta, TipoMovimentacao, type Category, type User } from '@prisma/client';
import { createApp } from '../src/server/app';
import { prisma } from '../src/server/lib/prisma';
import { hojeData, hojeIso, somarDias } from '../src/server/lib/datas';
import { cifrarSegredo, gerarSegredoTotp } from '../src/server/modules/auth/mfa';

const DOMINIO = '@vitest.altus.local';
const SENHA = 'SenhaDeTeste#2026';
const RUN = randomUUID().slice(0, 8);
const PREFIXO_CATEGORIA = 'Vitest Dash ';

const app = createApp();
type Agent = ReturnType<typeof request.agent>;

let fin: User;
let finAgent: Agent;
let gestorAgent: Agent;
let adminAgent: Agent;
let catReceita: Category[];
let catDespesa: Category[];
/** Saldo acumulado no fim de 2090-12 (antes dos dados de teste) */
let base: Prisma.Decimal;

const D = (v: string | number) => new Prisma.Decimal(v);

function dia(offset: number): Date {
  return somarDias(hojeData(), offset);
}

async function limpar(): Promise<void> {
  await prisma.account.deleteMany({ where: { criadoPor: { email: { endsWith: DOMINIO } } } });
  await prisma.report.deleteMany({ where: { geradoPor: { email: { endsWith: DOMINIO } } } });
  await prisma.goal.deleteMany({ where: { criadoPor: { email: { endsWith: DOMINIO } } } });
  await prisma.auditLog.deleteMany({ where: { usuarioEmail: { endsWith: DOMINIO } } });
  await prisma.transaction.deleteMany({ where: { criadoPor: { email: { endsWith: DOMINIO } } } });
  await prisma.category.deleteMany({ where: { nome: { startsWith: PREFIXO_CATEGORIA } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: DOMINIO } } });
}

async function criarUsuario(perfil: Perfil, senhaHash: string): Promise<User> {
  return prisma.user.create({
    data: { nome: `Teste ${perfil}`, email: `db-${perfil.toLowerCase()}-${randomUUID().slice(0, 8)}${DOMINIO}`, senhaHash, perfil },
  });
}

async function logar(user: User): Promise<Agent> {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ email: user.email, senha: SENHA });
  expect(res.status).toBe(200);
  return agent;
}

async function transacao(data: string, categoria: Category, valor: string, extra: Partial<Prisma.TransactionUncheckedCreateInput> = {}) {
  await prisma.transaction.create({
    data: {
      tipo: categoria.tipo,
      valor: D(valor),
      data: new Date(`${data}T00:00:00.000Z`),
      descricao: `Dash ${RUN}`,
      categoriaId: categoria.id,
      criadoPorId: fin.id,
      ...extra,
    },
  });
}

async function conta(tipo: TipoConta, valor: string, vencimento: Date, extra: Partial<Prisma.AccountUncheckedCreateInput> = {}) {
  await prisma.account.create({
    data: {
      tipo,
      descricao: `Dash ${RUN}`,
      contraparte: 'Contraparte de teste',
      valor: D(valor),
      vencimento,
      criadoPorId: fin.id,
      ...extra,
    },
  });
}

beforeAll(async () => {
  await limpar();
  const senhaHash = await bcrypt.hash(SENHA, 4);
  fin = await criarUsuario(Perfil.FINANCEIRO, senhaHash);
  const gestor = await criarUsuario(Perfil.GESTOR, senhaHash);
  finAgent = await logar(fin);
  gestorAgent = await logar(gestor);

  const admin = await criarUsuario(Perfil.ADMIN, senhaHash);
  const secret = gerarSegredoTotp();
  await prisma.user.update({ where: { id: admin.id }, data: { mfaAtivo: true, mfaSecret: cifrarSegredo(admin.id, secret) } });
  adminAgent = request.agent(app);
  expect((await adminAgent.post('/api/auth/login').send({ email: admin.email, senha: SENHA })).status).toBe(200);
  expect((await adminAgent.post('/api/auth/mfa/verify').send({ code: authenticator.generate(secret) })).status).toBe(200);

  catReceita = await Promise.all(
    [1, 2].map((n) => prisma.category.create({ data: { nome: `${PREFIXO_CATEGORIA}R${n} ${RUN}`, tipo: TipoMovimentacao.RECEITA } })),
  );
  catDespesa = await Promise.all(
    [1, 2, 3, 4, 5, 6, 7].map((n) => prisma.category.create({ data: { nome: `${PREFIXO_CATEGORIA}D${n} ${RUN}`, tipo: TipoMovimentacao.DESPESA } })),
  );

  const antes = await finAgent.get('/api/dashboard').query({ mes: '2090-12' });
  expect(antes.status).toBe(200);
  base = D(antes.body.saldo.atual);

  const [r1, r2] = catReceita as [Category, Category];
  const [d1, d2, d3, d4, d5, d6, d7] = catDespesa as [Category, Category, Category, Category, Category, Category, Category];

  // 2091-01: entradas 2000, saídas 500 · 2091-02: sem movimento
  await transacao('2091-01-10', r1, '2000.00');
  await transacao('2091-01-20', d1, '500.00');

  // 2091-03: receitas 1500,00 (3 lançamentos) · despesas 1075,50 (8 lançamentos, 7 categorias)
  await transacao('2091-03-02', r1, '600.00');
  await transacao('2091-03-15', r1, '400.00');
  await transacao('2091-03-31', r2, '500.00');
  await transacao('2091-03-01', d1, '200.00');
  await transacao('2091-03-20', d1, '100.00');
  await transacao('2091-03-05', d2, '250.00');
  await transacao('2091-03-06', d3, '200.00');
  await transacao('2091-03-07', d4, '150.00');
  await transacao('2091-03-08', d5, '100.00');
  await transacao('2091-03-09', d6, '50.00');
  await transacao('2091-03-10', d7, '25.50');
  // Excluída logicamente: nunca entra nos totais
  await transacao('2091-03-11', d1, '9999.00', { excluidoEm: new Date() });

  // 2091-04: só despesa (margem com receita zero)
  await transacao('2091-04-10', d1, '100.00');
});

afterAll(async () => {
  await limpar();
  await prisma.$disconnect();
});

describe('Dashboard: permissões e validação', () => {
  it('os três perfis veem o dashboard; sem sessão → 401', async () => {
    for (const agent of [finAgent, gestorAgent, adminAgent]) {
      const res = await agent.get('/api/dashboard');
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toContain('no-store');
      expect(res.body.contas.pagar).toHaveProperty('emAberto');
      expect(res.body.contas.receber).toHaveProperty('emAberto');
    }
    for (const agent of [finAgent, gestorAgent, adminAgent]) {
      expect((await agent.get('/api/dashboard/fluxo-caixa')).status).toBe(200);
    }
    expect((await request(app).get('/api/dashboard')).status).toBe(401);
    expect((await request(app).get('/api/dashboard/fluxo-caixa')).status).toBe(401);
  });

  it('o Gestor recebe os totais de contas pelo dashboard, mas continua sem acesso a /api/accounts', async () => {
    const res = await gestorAgent.get('/api/dashboard');
    expect(res.body.contas.pagar.emAberto).toEqual({ quantidade: expect.any(Number), valor: expect.any(String) });
    expect(res.body).not.toHaveProperty('links');
    expect((await gestorAgent.get('/api/accounts')).status).toBe(403);
  });

  it('sem `mes` usa o mês corrente de São Paulo, com saldo até hoje', async () => {
    const res = await finAgent.get('/api/dashboard');
    expect(res.body.mes).toBe(hojeIso().slice(0, 7));
    expect(res.body.hoje).toBe(hojeIso());
    expect(res.body.saldo.dataReferencia).toBe(hojeIso());
    expect(res.body.periodo.de).toBe(`${hojeIso().slice(0, 7)}-01`);
  });

  it('valida `mes`', async () => {
    for (const mes of ['2026-13', '2026-00', 'abc', '2026-1', '1999-12', '2101-01', '2026-10-01']) {
      const res = await finAgent.get('/api/dashboard').query({ mes });
      expect(res.status, mes).toBe(400);
      expect(res.body.error.details[0].campo).toBe('mes');
    }
  });
});

describe('Dashboard: indicadores do mês', () => {
  it('receitas, despesas, quantidade, lucro e margem (excluídas não contam)', async () => {
    const res = await finAgent.get('/api/dashboard').query({ mes: '2091-03' });
    expect(res.status).toBe(200);
    expect(res.body.mes).toBe('2091-03');
    expect(res.body.periodo).toEqual({ de: '2091-03-01', ate: '2091-03-31' });
    expect(res.body.receitas).toEqual({ valor: '1500.00', quantidade: 3 });
    expect(res.body.despesas).toEqual({ valor: '1075.50', quantidade: 8 });
    expect(res.body.resultado).toEqual({ valor: '424.50', margemPercentual: 28.3 });
  });

  it('margem é null quando não há receita (sem divisão por zero); prejuízo negativo', async () => {
    const abril = await finAgent.get('/api/dashboard').query({ mes: '2091-04' });
    expect(abril.body.receitas).toEqual({ valor: '0.00', quantidade: 0 });
    expect(abril.body.resultado).toEqual({ valor: '-100.00', margemPercentual: null });

    const vazio = await finAgent.get('/api/dashboard').query({ mes: '2091-06' });
    expect(vazio.body.receitas.valor).toBe('0.00');
    expect(vazio.body.despesas.valor).toBe('0.00');
    expect(vazio.body.resultado).toEqual({ valor: '0.00', margemPercentual: null });
    expect(vazio.body.despesasPorCategoria).toEqual([]);
    expect(vazio.body.receitasPorCategoria).toEqual([]);
  });

  it('saldo acumulado até o fim do período e variação sobre o fim do mês anterior', async () => {
    const res = await finAgent.get('/api/dashboard').query({ mes: '2091-03' });
    const anterior = base.plus('1500.00'); // fim de fevereiro = fim de janeiro
    const atual = anterior.plus('424.50');
    expect(res.body.saldo.atual).toBe(atual.toFixed(2));
    expect(res.body.saldo.mesAnterior).toBe(anterior.toFixed(2));
    expect(res.body.saldo.dataReferencia).toBe('2091-03-31');
    if (anterior.isZero()) {
      expect(res.body.saldo.variacaoPercentual).toBeNull();
    } else {
      const esperado = D('424.50').div(anterior.abs()).times(100).toDecimalPlaces(1).toNumber();
      expect(res.body.saldo.variacaoPercentual).toBe(esperado);
    }

    const fev = await finAgent.get('/api/dashboard').query({ mes: '2091-02' });
    expect(fev.body.saldo.atual).toBe(anterior.toFixed(2));
    expect(fev.body.saldo.mesAnterior).toBe(anterior.toFixed(2));
    if (!anterior.isZero()) expect(fev.body.saldo.variacaoPercentual).toBe(0);
  });

  it('evolução: 6 meses terminando no mês consultado, com zeros nos meses sem movimento', async () => {
    const res = await finAgent.get('/api/dashboard').query({ mes: '2091-03' });
    expect(res.body.evolucao).toEqual([
      { mes: '2090-10', entradas: '0.00', saidas: '0.00' },
      { mes: '2090-11', entradas: '0.00', saidas: '0.00' },
      { mes: '2090-12', entradas: '0.00', saidas: '0.00' },
      { mes: '2091-01', entradas: '2000.00', saidas: '500.00' },
      { mes: '2091-02', entradas: '0.00', saidas: '0.00' },
      { mes: '2091-03', entradas: '1500.00', saidas: '1075.50' },
    ]);
  });

  it('despesas por categoria: top 5 ordenado + "Outras"; receitas por categoria', async () => {
    const res = await finAgent.get('/api/dashboard').query({ mes: '2091-03' });
    const [r1, r2] = catReceita as [Category, Category];
    const [d1, d2, d3, d4, d5] = catDespesa as [Category, Category, Category, Category, Category];

    expect(res.body.despesasPorCategoria).toEqual([
      { categoriaId: d1.id, nome: d1.nome, valor: '300.00', quantidade: 2, percentual: 27.9 },
      { categoriaId: d2.id, nome: d2.nome, valor: '250.00', quantidade: 1, percentual: 23.2 },
      { categoriaId: d3.id, nome: d3.nome, valor: '200.00', quantidade: 1, percentual: 18.6 },
      { categoriaId: d4.id, nome: d4.nome, valor: '150.00', quantidade: 1, percentual: 13.9 },
      { categoriaId: d5.id, nome: d5.nome, valor: '100.00', quantidade: 1, percentual: 9.3 },
      { categoriaId: null, nome: 'Outras', valor: '75.50', quantidade: 2, percentual: 7 },
    ]);
    expect(res.body.receitasPorCategoria).toEqual([
      { categoriaId: r1.id, nome: r1.nome, valor: '1000.00', quantidade: 2, percentual: 66.7 },
      { categoriaId: r2.id, nome: r2.nome, valor: '500.00', quantidade: 1, percentual: 33.3 },
    ]);
  });
});

describe('Dashboard: contas a pagar e a receber', () => {
  it('em aberto, vencidas, a vencer em 7 dias e próxima a vencer (diferença antes/depois)', async () => {
    const antes = (await gestorAgent.get('/api/dashboard')).body.contas;

    await conta(TipoConta.PAGAR, '100.00', dia(-5)); // vencida
    await conta(TipoConta.PAGAR, '50.00', dia(0)); // vence hoje
    await conta(TipoConta.PAGAR, '200.00', dia(2));
    await conta(TipoConta.PAGAR, '700.00', dia(-3), { status: StatusConta.PAGO, pagoEm: dia(-3) }); // paga: ignora
    await conta(TipoConta.PAGAR, '800.00', dia(1), { excluidoEm: new Date() }); // excluída: ignora
    await conta(TipoConta.RECEBER, '300.00', dia(10));
    await conta(TipoConta.RECEBER, '400.00', dia(40));

    const depois = (await gestorAgent.get('/api/dashboard')).body.contas;
    const delta = (a: { quantidade: number; valor: string }, b: { quantidade: number; valor: string }) => ({
      quantidade: b.quantidade - a.quantidade,
      valor: D(b.valor).minus(a.valor).toFixed(2),
    });

    expect(delta(antes.pagar.emAberto, depois.pagar.emAberto)).toEqual({ quantidade: 3, valor: '350.00' });
    expect(delta(antes.pagar.vencidas, depois.pagar.vencidas)).toEqual({ quantidade: 1, valor: '100.00' });
    expect(delta(antes.pagar.aVencer7Dias, depois.pagar.aVencer7Dias)).toEqual({ quantidade: 2, valor: '250.00' });
    expect(delta(antes.receber.emAberto, depois.receber.emAberto)).toEqual({ quantidade: 2, valor: '700.00' });
    expect(delta(antes.receber.vencidas, depois.receber.vencidas)).toEqual({ quantidade: 0, valor: '0.00' });
    expect(delta(antes.receber.aVencer7Dias, depois.receber.aVencer7Dias)).toEqual({ quantidade: 0, valor: '0.00' });

    expect(depois.pagar.proxima).toMatchObject({ tipo: 'PAGAR', diasParaVencer: 0, vencimento: hojeIso() });
    expect(depois.receber.proxima.diasParaVencer).toBeGreaterThanOrEqual(0);
    expect(depois.receber.proxima.diasParaVencer).toBeLessThanOrEqual(10);
  });
});

describe('Fluxo de caixa', () => {
  it('saldo inicial, entradas, saídas e saldo final por mês, com total', async () => {
    const res = await finAgent.get('/api/dashboard/fluxo-caixa').query({ de: '2091-01-01', ate: '2091-03-31', agrupar: 'mes' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ de: '2091-01-01', ate: '2091-03-31', agrupar: 'mes', saldoInicial: base.toFixed(2) });
    const s1 = base.plus('1500.00');
    const s3 = s1.plus('424.50');
    expect(res.body.intervalos).toEqual([
      { inicio: '2091-01-01', fim: '2091-01-31', saldoInicial: base.toFixed(2), entradas: '2000.00', saidas: '500.00', resultado: '1500.00', saldoFinal: s1.toFixed(2) },
      { inicio: '2091-02-01', fim: '2091-02-28', saldoInicial: s1.toFixed(2), entradas: '0.00', saidas: '0.00', resultado: '0.00', saldoFinal: s1.toFixed(2) },
      { inicio: '2091-03-01', fim: '2091-03-31', saldoInicial: s1.toFixed(2), entradas: '1500.00', saidas: '1075.50', resultado: '424.50', saldoFinal: s3.toFixed(2) },
    ]);
    expect(res.body.totais).toEqual({ entradas: '3500.00', saidas: '1575.50', resultado: '1924.50', saldoFinal: s3.toFixed(2) });
  });

  it('agrupa por dia (um intervalo por dia, zeros incluídos) e por semana (segunda a domingo, recortada)', async () => {
    const porDia = await finAgent.get('/api/dashboard/fluxo-caixa').query({ de: '2091-03-01', ate: '2091-03-31', agrupar: 'dia' });
    expect(porDia.body.intervalos).toHaveLength(31);
    expect(porDia.body.intervalos[0]).toMatchObject({ inicio: '2091-03-01', fim: '2091-03-01', entradas: '0.00', saidas: '200.00' });
    expect(porDia.body.intervalos[3]).toMatchObject({ inicio: '2091-03-04', entradas: '0.00', saidas: '0.00' });
    expect(porDia.body.totais).toMatchObject({ entradas: '1500.00', saidas: '1075.50' });

    const porSemana = await finAgent.get('/api/dashboard/fluxo-caixa').query({ de: '2091-03-01', ate: '2091-03-31', agrupar: 'semana' });
    const semanas = porSemana.body.intervalos as Array<{ inicio: string; fim: string; entradas: string; saidas: string }>;
    expect(semanas[0]?.inicio).toBe('2091-03-01');
    expect(semanas.at(-1)?.fim).toBe('2091-03-31');
    for (const s of semanas.slice(1)) expect(new Date(`${s.inicio}T00:00:00Z`).getUTCDay()).toBe(1);
    const soma = (campo: 'entradas' | 'saidas') => semanas.reduce((t, s) => t.plus(s[campo]), D(0)).toFixed(2);
    expect(soma('entradas')).toBe('1500.00');
    expect(soma('saidas')).toBe('1075.50');
    expect(porSemana.body.totais.saldoFinal).toBe(base.plus('1924.50').toFixed(2));
  });

  it('valida intervalo (de ≤ até, máximo de 366 dias) e agrupamento', async () => {
    const get = (query: Record<string, string>) => finAgent.get('/api/dashboard/fluxo-caixa').query(query);
    expect((await get({ de: '2091-03-10', ate: '2091-03-01' })).status).toBe(400);
    expect((await get({ de: '2091-01-01', ate: '2092-01-02' })).status).toBe(400); // 367 dias
    expect((await get({ de: '2091-01-01', ate: '2092-01-01' })).status).toBe(200); // 366 dias
    expect((await get({ de: '2091-02-30', ate: '2091-03-01' })).status).toBe(400);
    expect((await get({ agrupar: 'ano' })).status).toBe(400);

    const soDe = await get({ de: '2091-02-10' });
    expect(soDe.body).toMatchObject({ de: '2091-02-10', ate: '2091-02-28', agrupar: 'dia' });
  });

  it('projeção de 30 dias: saldo atual + a receber − a pagar em aberto (inclui vencidas)', async () => {
    // Contas do describe anterior já existem: mede a diferença com uma nova leva
    const antes = (await finAgent.get('/api/dashboard/fluxo-caixa')).body.projecao;

    await conta(TipoConta.PAGAR, '30.00', dia(-2)); // vencida → dia 0
    await conta(TipoConta.PAGAR, '20.00', dia(30));
    await conta(TipoConta.PAGAR, '999.00', dia(31)); // fora do horizonte
    await conta(TipoConta.RECEBER, '45.00', dia(15));

    const depois = (await finAgent.get('/api/dashboard/fluxo-caixa')).body.projecao;
    expect(depois.de).toBe(hojeIso());
    expect(depois.dias).toBe(30);
    expect(depois.serie).toHaveLength(31);
    expect(depois.serie[0].data).toBe(hojeIso());

    expect(D(depois.aPagar.valor).minus(antes.aPagar.valor).toFixed(2)).toBe('50.00');
    expect(depois.aPagar.quantidade - antes.aPagar.quantidade).toBe(2);
    expect(D(depois.aReceber.valor).minus(antes.aReceber.valor).toFixed(2)).toBe('45.00');
    expect(D(depois.vencidas.pagar.valor).minus(antes.vencidas.pagar.valor).toFixed(2)).toBe('30.00');

    // Identidade: saldo projetado = atual + a receber − a pagar = último ponto da série
    const esperado = D(depois.saldoAtual).plus(depois.aReceber.valor).minus(depois.aPagar.valor).toFixed(2);
    expect(depois.saldoProjetado).toBe(esperado);
    expect(depois.serie[30].saldo).toBe(esperado);
    expect(D(depois.serie[0].saidas).minus(antes.serie[0].saidas).toFixed(2)).toBe('30.00');
    expect(D(depois.serie[15].entradas).minus(antes.serie[15].entradas).toFixed(2)).toBe('45.00');
  });
});
