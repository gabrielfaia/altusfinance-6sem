import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { authenticator } from 'otplib';
import { Workbook } from 'exceljs';
import { Perfil, Prisma, StatusConta, TipoConta, TipoMovimentacao, type Category, type User } from '@prisma/client';
import { createApp } from '../src/server/app';
import { prisma } from '../src/server/lib/prisma';
import { hojeData, somarDias } from '../src/server/lib/datas';
import { toIsoDate } from '../src/server/lib/schemas';
import { cifrarSegredo, gerarSegredoTotp } from '../src/server/modules/auth/mfa';
import { linhaDre } from '../src/server/modules/reports/reports.data';

const DOMINIO = '@vitest.altus.local';
const SENHA = 'SenhaDeTeste#2026';
const RUN = randomUUID().slice(0, 8);
const PREFIXO_CATEGORIA = 'Vitest Rel ';

const app = createApp();
type Agent = ReturnType<typeof request.agent>;

let fin: User;
let gestor: User;
let finAgent: Agent;
let gestorAgent: Agent;
let adminAgent: Agent;
const cat: Record<string, Category> = {};

const D = (v: string | number) => new Prisma.Decimal(v);
const dia = (offset: number) => somarDias(hojeData(), offset);
const iso = (offset: number) => toIsoDate(dia(offset));

/** Corpo binário (PDF/XLSX) como Buffer no supertest. */
function binario(res: NodeJS.ReadableStream, cb: (err: Error | null, body: Buffer) => void): void {
  const partes: Buffer[] = [];
  res.on('data', (c: Buffer) => partes.push(Buffer.from(c)));
  res.on('end', () => cb(null, Buffer.concat(partes)));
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
    data: { nome: `Teste ${perfil}`, email: `rel-${perfil.toLowerCase()}-${randomUUID().slice(0, 8)}${DOMINIO}`, senhaHash, perfil },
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
      descricao: `Rel ${RUN}`,
      categoriaId: categoria.id,
      criadoPorId: fin.id,
      ...extra,
    },
  });
}

async function conta(tipo: TipoConta, contraparte: string, valor: string, vencimento: Date, extra: Partial<Prisma.AccountUncheckedCreateInput> = {}) {
  await prisma.account.create({
    data: { tipo, descricao: `Rel ${RUN}`, contraparte, valor: D(valor), vencimento, criadoPorId: fin.id, ...extra },
  });
}

interface Secao {
  titulo: string;
  linhas: Array<{ valores: Record<string, unknown>; estilo?: string; nivel?: number }>;
  total: Record<string, unknown> | null;
}

function secao(body: { secoes: Secao[] }, titulo: string): Secao {
  const s = body.secoes.find((x) => x.titulo === titulo);
  expect(s, `seção "${titulo}"`).toBeDefined();
  return s as Secao;
}

function resumo(body: { resumo: Array<{ rotulo: string; valor: unknown }> }, rotulo: string): unknown {
  const item = body.resumo.find((r) => r.rotulo === rotulo);
  expect(item, `resumo "${rotulo}"`).toBeDefined();
  return item?.valor;
}

const dados = (agent: Agent, query: Record<string, string | number>) => agent.get('/api/reports/dados').query(query);

beforeAll(async () => {
  await limpar();
  const senhaHash = await bcrypt.hash(SENHA, 4);
  fin = await criarUsuario(Perfil.FINANCEIRO, senhaHash);
  gestor = await criarUsuario(Perfil.GESTOR, senhaHash);
  finAgent = await logar(fin);
  gestorAgent = await logar(gestor);

  const admin = await criarUsuario(Perfil.ADMIN, senhaHash);
  const secret = gerarSegredoTotp();
  await prisma.user.update({ where: { id: admin.id }, data: { mfaAtivo: true, mfaSecret: cifrarSegredo(admin.id, secret) } });
  adminAgent = request.agent(app);
  expect((await adminAgent.post('/api/auth/login').send({ email: admin.email, senha: SENHA })).status).toBe(200);
  expect((await adminAgent.post('/api/auth/mfa/verify').send({ code: authenticator.generate(secret) })).status).toBe(200);

  const novas: Array<[string, TipoMovimentacao]> = [
    ['Vendas', TipoMovimentacao.RECEITA],
    ['Servicos', TipoMovimentacao.RECEITA],
    ['Impostos', TipoMovimentacao.DESPESA],
    ['Fornecedores', TipoMovimentacao.DESPESA],
    ['Folha', TipoMovimentacao.DESPESA],
    ['Aluguel', TipoMovimentacao.DESPESA],
    ['Marketing', TipoMovimentacao.DESPESA],
    ['Diversos', TipoMovimentacao.DESPESA],
  ];
  for (const [nome, tipo] of novas) {
    cat[nome] = await prisma.category.create({ data: { nome: `${PREFIXO_CATEGORIA}${nome} ${RUN}`, tipo } });
  }
  const c = (n: string) => cat[n] as Category;

  // 2092-01: receitas 1800,00 (3) · despesas 1075,00 (6)
  await transacao('2092-01-05', c('Vendas'), '1000.00');
  await transacao('2092-01-20', c('Vendas'), '500.00', { descricao: `Venda Cliente Alfa ${RUN}` });
  await transacao('2092-01-10', c('Servicos'), '300.00');
  await transacao('2092-01-15', c('Impostos'), '150.00');
  await transacao('2092-01-12', c('Fornecedores'), '200.00');
  await transacao('2092-01-25', c('Folha'), '400.00');
  await transacao('2092-01-05', c('Aluguel'), '250.00');
  await transacao('2092-01-18', c('Marketing'), '50.00');
  await transacao('2092-01-28', c('Diversos'), '25.00');
  await transacao('2092-01-29', c('Diversos'), '9999.00', { excluidoEm: new Date() }); // excluída: nunca entra
  // 2092-02: receitas 900,00 · despesas 400,00 · 2092-03: sem movimento
  await transacao('2092-02-10', c('Vendas'), '900.00');
  await transacao('2092-02-25', c('Folha'), '400.00');

  // Contas a receber (inadimplência), com o RUN na contraparte para isolar
  await conta(TipoConta.RECEBER, `Cliente A ${RUN}`, '100.00', dia(-10));
  await conta(TipoConta.RECEBER, `Cliente A ${RUN}`, '50.00', dia(-40));
  await conta(TipoConta.RECEBER, `Cliente B ${RUN}`, '200.00', dia(-5));
  await conta(TipoConta.RECEBER, `Cliente B ${RUN}`, '300.00', dia(5)); // a vencer
  await conta(TipoConta.RECEBER, `Cliente B ${RUN}`, '80.00', dia(-3), { status: StatusConta.PAGO, pagoEm: dia(-1) }); // recebida
  await conta(TipoConta.RECEBER, `Cliente C ${RUN}`, '999.00', dia(-2), { excluidoEm: new Date() }); // excluída
  await conta(TipoConta.PAGAR, `Fornecedor ${RUN}`, '70.00', dia(-2));
});

afterAll(async () => {
  await limpar();
  await prisma.$disconnect();
});

describe('Relatórios: acesso e validação', () => {
  it('sem sessão → 401 em todas as rotas', async () => {
    expect((await request(app).get('/api/reports')).status).toBe(401);
    expect((await request(app).get('/api/reports/dados').query({ tipo: 'DRE', de: '2092-01-01', ate: '2092-01-31' })).status).toBe(401);
    expect((await request(app).post('/api/reports').send({ tipo: 'DRE', de: '2092-01-01', ate: '2092-01-31', formato: 'PDF' })).status).toBe(401);
    expect((await request(app).get('/api/reports/1/download')).status).toBe(401);
    expect((await request(app).post('/api/reports/1/aprovar')).status).toBe(401);
  });

  it('os três perfis veem os dados e o histórico', async () => {
    for (const agent of [finAgent, gestorAgent, adminAgent]) {
      const res = await dados(agent, { tipo: 'RECEITAS', de: '2092-01-01', ate: '2092-01-31' });
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toContain('no-store');
      expect((await agent.get('/api/reports')).status).toBe(200);
    }
  });

  it('valida tipo, período (obrigatório, de ≤ até, máx. 366 dias, data real) e categoria', async () => {
    const campo = (res: request.Response) => res.body.error.details[0].campo;

    let res = await dados(finAgent, { tipo: 'RECEITAS' });
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d: { campo: string }) => d.campo)).toEqual(expect.arrayContaining(['de', 'ate']));

    res = await dados(finAgent, { tipo: 'XYZ', de: '2092-01-01', ate: '2092-01-31' });
    expect(res.status).toBe(400);
    expect(campo(res)).toBe('tipo');

    res = await dados(finAgent, { tipo: 'RECEITAS', de: '2092-02-01', ate: '2092-01-01' });
    expect(res.status).toBe(400);
    expect(campo(res)).toBe('ate');

    expect((await dados(finAgent, { tipo: 'RECEITAS', de: '2092-01-01', ate: '2093-01-02' })).status).toBe(400); // 368 dias
    expect((await dados(finAgent, { tipo: 'RECEITAS', de: '2092-01-01', ate: '2092-12-31' })).status).toBe(200); // 366 (bissexto)

    res = await dados(finAgent, { tipo: 'RECEITAS', de: '2092-02-30', ate: '2092-03-01' });
    expect(res.status).toBe(400);
    expect(campo(res)).toBe('de');

    // Categoria de despesa num relatório de receitas; categoria inexistente
    res = await dados(finAgent, { tipo: 'RECEITAS', de: '2092-01-01', ate: '2092-01-31', categoriaId: (cat.Folha as Category).id });
    expect(res.status).toBe(400);
    expect(campo(res)).toBe('categoriaId');
    res = await dados(finAgent, { tipo: 'RECEITAS', de: '2092-01-01', ate: '2092-01-31', categoriaId: 2_147_483_000 });
    expect(res.status).toBe(400);

    expect((await dados(finAgent, { tipo: 'PROJECAO' })).status).toBe(200);
  });
});

describe('Relatórios: dados de cada tipo', () => {
  it('Receitas: total, quantidade, média, por categoria e listagem (excluídas não entram)', async () => {
    const res = await dados(finAgent, { tipo: 'RECEITAS', de: '2092-01-01', ate: '2092-01-31' });
    expect(res.body.titulo).toBe('Receitas – Janeiro/2092');
    expect(res.body.periodo).toEqual({ de: '2092-01-01', ate: '2092-01-31' });
    expect(resumo(res.body, 'Total de receitas')).toBe('1800.00');
    expect(resumo(res.body, 'Lançamentos')).toBe(3);
    expect(resumo(res.body, 'Valor médio por lançamento')).toBe('600.00');

    const porCat = secao(res.body, 'Receitas por categoria');
    expect(porCat.linhas.map((l) => [l.valores.valor, l.valores.percentual])).toEqual([
      ['1500.00', 83.3],
      ['300.00', 16.7],
    ]);
    expect(porCat.total).toMatchObject({ quantidade: 3, valor: '1800.00' });

    const lista = secao(res.body, 'Receitas do período');
    expect(lista.linhas).toHaveLength(3);
    expect(lista.linhas[0]?.valores).toMatchObject({ data: '2092-01-05', valor: '1000.00' });

    const vendas = await dados(finAgent, { tipo: 'RECEITAS', de: '2092-01-01', ate: '2092-01-31', categoriaId: (cat.Vendas as Category).id });
    expect(resumo(vendas.body, 'Total de receitas')).toBe('1500.00');
    expect(vendas.body.filtros).toEqual(expect.arrayContaining([{ rotulo: 'Categoria', valor: (cat.Vendas as Category).nome }]));
    const alfa = await dados(finAgent, { tipo: 'RECEITAS', de: '2092-01-01', ate: '2092-01-31', contraparte: 'cliente alfa' });
    expect(resumo(alfa.body, 'Total de receitas')).toBe('500.00');
  });

  it('Despesas: total e quantidade sem a excluída', async () => {
    const res = await dados(finAgent, { tipo: 'DESPESAS', de: '2092-01-01', ate: '2092-01-31' });
    expect(resumo(res.body, 'Total de despesas')).toBe('1075.00');
    expect(resumo(res.body, 'Lançamentos')).toBe(6);
    expect(secao(res.body, 'Despesas do período').linhas).toHaveLength(6);
  });

  it('DRE: mapeamento de categorias e linhas do demonstrativo', async () => {
    expect(linhaDre(TipoMovimentacao.RECEITA, 'Vendas')).toBe('RECEITA');
    expect(linhaDre(TipoMovimentacao.DESPESA, 'Impostos')).toBe('DEDUCOES');
    expect(linhaDre(TipoMovimentacao.DESPESA, 'Fornecedores')).toBe('CUSTOS');
    expect(linhaDre(TipoMovimentacao.DESPESA, 'Folha de pagamento')).toBe('PESSOAL');
    expect(linhaDre(TipoMovimentacao.DESPESA, 'Aluguel e condomínio')).toBe('ADMINISTRATIVAS');
    expect(linhaDre(TipoMovimentacao.DESPESA, 'Utilidades')).toBe('ADMINISTRATIVAS');
    expect(linhaDre(TipoMovimentacao.DESPESA, 'Serviços contratados')).toBe('ADMINISTRATIVAS');
    expect(linhaDre(TipoMovimentacao.DESPESA, 'Marketing')).toBe('COMERCIAIS');
    expect(linhaDre(TipoMovimentacao.DESPESA, 'Outras despesas')).toBe('OUTRAS');

    const res = await dados(gestorAgent, { tipo: 'DRE', de: '2092-01-01', ate: '2092-01-31' });
    expect(res.status).toBe(200);
    const linhas = secao(res.body, 'Demonstrativo de resultado').linhas;
    const linha = (descricao: string) => linhas.find((l) => l.valores.descricao === descricao)?.valores;

    expect(linha('Receita operacional bruta')).toMatchObject({ valor: '1800.00', av: 100 });
    expect(linha('(-) Deduções e impostos sobre a receita')).toMatchObject({ valor: '-150.00' });
    expect(linha('(=) Receita operacional líquida')).toMatchObject({ valor: '1650.00' });
    expect(linha('(-) Custos operacionais (fornecedores e mercadorias)')).toMatchObject({ valor: '-200.00' });
    expect(linha('(=) Lucro bruto')).toMatchObject({ valor: '1450.00' });
    expect(linha('(-) Despesas com pessoal')).toMatchObject({ valor: '-400.00' });
    expect(linha('(-) Despesas administrativas')).toMatchObject({ valor: '-250.00' });
    expect(linha('(-) Despesas comerciais e de marketing')).toMatchObject({ valor: '-50.00' });
    expect(linha('(-) Outras despesas operacionais')).toMatchObject({ valor: '-25.00' });
    expect(linha('(=) Total das despesas operacionais')).toMatchObject({ valor: '-725.00' });
    expect(linha('(=) Resultado líquido do período')).toMatchObject({ valor: '725.00', av: 40.3 });
    expect(linhas.find((l) => l.valores.descricao === (cat.Impostos as Category).nome)).toMatchObject({ nivel: 1 });

    expect(resumo(res.body, 'Lucro do período')).toBe('725.00');
    expect(resumo(res.body, 'Margem líquida')).toBe(40.3);
  });

  it('Comparativo mensal: mês a mês com variação % e margem', async () => {
    const res = await dados(finAgent, { tipo: 'COMPARATIVO_MENSAL', de: '2092-01-01', ate: '2092-03-31' });
    const s = secao(res.body, 'Comparativo mês a mês');
    expect(s.linhas.map((l) => l.valores)).toEqual([
      { mes: 'Janeiro/2092', receitas: '1800.00', varReceitas: null, despesas: '1075.00', varDespesas: null, resultado: '725.00', varResultado: null, margem: 40.3 },
      { mes: 'Fevereiro/2092', receitas: '900.00', varReceitas: -50, despesas: '400.00', varDespesas: -62.8, resultado: '500.00', varResultado: -31, margem: 55.6 },
      { mes: 'Março/2092', receitas: '0.00', varReceitas: -100, despesas: '0.00', varDespesas: -100, resultado: '0.00', varResultado: -100, margem: null },
    ]);
    expect(s.total).toMatchObject({ receitas: '2700.00', despesas: '1475.00', resultado: '1225.00', margem: 45.4 });

    // Filtros na série (SQL): só receitas da categoria Vendas; cliente "alfa"
    const vendas = await dados(finAgent, {
      tipo: 'COMPARATIVO_MENSAL',
      de: '2092-01-01',
      ate: '2092-02-29',
      tipoMovimentacao: 'RECEITA',
      categoriaId: (cat.Vendas as Category).id,
    });
    expect(secao(vendas.body, 'Comparativo mês a mês').linhas.map((l) => [l.valores.receitas, l.valores.despesas])).toEqual([
      ['1500.00', '0.00'],
      ['900.00', '0.00'],
    ]);
    const alfa = await dados(finAgent, { tipo: 'COMPARATIVO_MENSAL', de: '2092-01-01', ate: '2092-01-31', contraparte: 'ALFA' });
    expect(secao(alfa.body, 'Comparativo mês a mês').total).toMatchObject({ receitas: '500.00', despesas: '0.00' });
  });

  it('Fluxo de caixa (reutiliza o do dashboard) e categorias financeiras', async () => {
    const fluxo = await dados(finAgent, { tipo: 'FLUXO_CAIXA', de: '2092-01-01', ate: '2092-01-31' });
    const porDia = secao(fluxo.body, 'Fluxo de caixa por dia');
    expect(porDia.linhas).toHaveLength(31);
    expect(porDia.total).toMatchObject({ entradas: '1800.00', saidas: '1075.00', resultado: '725.00' });
    const saldoInicial = D(resumo(fluxo.body, 'Saldo inicial') as string);
    expect(resumo(fluxo.body, 'Saldo final')).toBe(saldoInicial.plus('725.00').toFixed(2));

    const semanas = await dados(finAgent, { tipo: 'FLUXO_CAIXA', de: '2092-01-01', ate: '2092-02-29' });
    expect(secao(semanas.body, 'Fluxo de caixa por semana').total).toMatchObject({ entradas: '2700.00', saidas: '1475.00' });

    const cats = await dados(finAgent, { tipo: 'CATEGORIAS', de: '2092-01-01', ate: '2092-01-31' });
    expect(secao(cats.body, 'Receitas por categoria').total).toMatchObject({ valor: '1800.00', quantidade: 3 });
    expect(secao(cats.body, 'Despesas por categoria').total).toMatchObject({ valor: '1075.00', quantidade: 6 });
    expect(resumo(cats.body, 'Resultado')).toBe('725.00');
    const soDespesas = await dados(finAgent, { tipo: 'CATEGORIAS', de: '2092-01-01', ate: '2092-01-31', tipoMovimentacao: 'DESPESA' });
    expect(soDespesas.body.secoes).toHaveLength(1);
  });

  it('Inadimplência: só a receber vencidas (statusEfetivo), por cliente, com dias de atraso e taxa', async () => {
    const res = await dados(gestorAgent, { tipo: 'INADIMPLENCIA', de: iso(-60), ate: iso(30), contraparte: RUN });
    expect(res.status).toBe(200);
    expect(resumo(res.body, 'Total vencido')).toBe('350.00');
    expect(resumo(res.body, 'Títulos vencidos')).toBe(3);
    expect(resumo(res.body, 'Clientes inadimplentes')).toBe(2);
    expect(resumo(res.body, 'Atraso médio (dias)')).toBe(18);
    expect(resumo(res.body, 'Taxa de inadimplência')).toBe(81.4); // 350 / (100 + 50 + 200 + 80)

    const porCliente = secao(res.body, 'Inadimplência por cliente');
    expect(porCliente.linhas.map((l) => l.valores)).toEqual([
      { cliente: `Cliente B ${RUN}`, quantidade: 1, maiorAtraso: 5, valor: '200.00', percentual: 57.1 },
      { cliente: `Cliente A ${RUN}`, quantidade: 2, maiorAtraso: 40, valor: '150.00', percentual: 42.9 },
    ]);
    const faixas = secao(res.body, 'Por faixa de atraso').linhas.map((l) => [l.valores.faixa, l.valores.quantidade, l.valores.valor]);
    expect(faixas).toEqual([
      ['1 a 30 dias', 2, '300.00'],
      ['31 a 60 dias', 1, '50.00'],
      ['61 a 90 dias', 0, '0.00'],
      ['Mais de 90 dias', 0, '0.00'],
    ]);
    const titulos = secao(res.body, 'Títulos vencidos').linhas.map((l) => l.valores.atraso);
    expect(titulos.sort()).toEqual([10, 40, 5].sort());
  });

  it('Contas a pagar/receber com status calculado na leitura', async () => {
    const pagar = await dados(finAgent, { tipo: 'CONTAS_PAGAR', de: iso(-60), ate: iso(30), contraparte: RUN });
    const linhas = secao(pagar.body, 'Contas a pagar por vencimento').linhas;
    expect(linhas).toHaveLength(1);
    expect(linhas[0]?.valores).toMatchObject({ status: 'Vencida', atraso: 2, valor: '70.00' });

    const receber = await dados(finAgent, { tipo: 'CONTAS_RECEBER', de: iso(-60), ate: iso(30), contraparte: RUN, status: 'PAGO' });
    const pagas = secao(receber.body, 'Contas a receber por vencimento').linhas;
    expect(pagas).toHaveLength(1);
    expect(pagas[0]?.valores).toMatchObject({ status: 'Recebida', valorPago: '80.00' });
  });

  it('Projeção financeira: 90 dias com marcos 30/60/90 (diferença antes/depois)', async () => {
    const antes = await dados(finAgent, { tipo: 'PROJECAO' });
    expect(antes.body.periodo).toEqual({ de: iso(0), ate: iso(90) });
    const marcosAntes = secao(antes.body, 'Saldo projetado por horizonte').linhas.map((l) => l.valores);
    expect(marcosAntes.map((m) => m.horizonte)).toEqual(['30 dias', '60 dias', '90 dias']);

    await conta(TipoConta.RECEBER, `Projecao ${RUN}`, '45.00', dia(75));

    const depois = await dados(finAgent, { tipo: 'PROJECAO' });
    const marcos = secao(depois.body, 'Saldo projetado por horizonte').linhas.map((l) => l.valores);
    const diff = (i: number, campo: string) => D(marcos[i]?.[campo] as string).minus(marcosAntes[i]?.[campo] as string).toFixed(2);
    expect(diff(0, 'aReceber')).toBe('0.00');
    expect(diff(1, 'aReceber')).toBe('0.00');
    expect(diff(2, 'aReceber')).toBe('45.00');
    expect(diff(2, 'saldoProjetado')).toBe('45.00');

    // Identidade: saldo projetado em 90 dias = atual + a receber − a pagar
    const m90 = marcos[2] as Record<string, string>;
    expect(D(m90.saldoAtual as string).plus(m90.aReceber as string).minus(m90.aPagar as string).toFixed(2)).toBe(m90.saldoProjetado);
  });
});

describe('Relatórios: geração, exportação e aprovação', () => {
  let dreId: number;
  let xlsxId: number;
  let doGestorId: number;

  it('POST cria o relatório pendente (com auditoria) e congela os dados', async () => {
    const res = await finAgent.post('/api/reports').send({ tipo: 'DRE', de: '2092-01-01', ate: '2092-01-31', formato: 'PDF' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      tipo: 'DRE',
      formato: 'PDF',
      status: 'AGUARDANDO_APROVACAO',
      titulo: 'DRE simplificado – Janeiro/2092',
      periodo: { de: '2092-01-01', ate: '2092-01-31' },
      geradoPor: { id: fin.id },
      decididoPor: null,
      podeDecidir: false,
      podeBaixar: true,
    });
    expect(res.body.filtros[0]).toEqual({ rotulo: 'Período', valor: '01/01/2092 a 31/01/2092' });
    dreId = res.body.id;

    const salvo = await prisma.report.findUniqueOrThrow({ where: { id: dreId } });
    expect(salvo.dados).toBeTruthy();
    const log = await prisma.auditLog.findFirst({ where: { entidade: 'Report', entidadeId: String(dreId), acao: 'CRIACAO' } });
    expect(log?.usuarioId).toBe(fin.id);

    const semFormato = await finAgent.post('/api/reports').send({ tipo: 'DRE', de: '2092-01-01', ate: '2092-01-31' });
    expect(semFormato.status).toBe(400);
    expect(semFormato.body.error.details[0].campo).toBe('formato');
  });

  it('download PDF: application/pdf, anexo .pdf, começa com %PDF e grava EXPORTACAO', async () => {
    const res = await finAgent.get(`/api/reports/${dreId}/download`).buffer(true).parse(binario);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/pdf');
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="altus-dre-simplificado-2092-01-01-a-2092-01-31-r\d+\.pdf"$/);
    const corpo = res.body as Buffer;
    expect(corpo.subarray(0, 4).toString('latin1')).toBe('%PDF');

    const log = await prisma.auditLog.findFirst({ where: { entidade: 'Report', entidadeId: String(dreId), acao: 'EXPORTACAO' } });
    expect(log).toMatchObject({ usuarioId: fin.id });
  });

  it('download XLSX: tipo correto, assinatura ZIP, números e datas reais, cabeçalho congelado', async () => {
    const criado = await finAgent.post('/api/reports').send({ tipo: 'RECEITAS', de: '2092-01-01', ate: '2092-01-31', formato: 'XLSX' });
    expect(criado.status).toBe(201);
    xlsxId = criado.body.id;

    const res = await gestorAgent.get(`/api/reports/${xlsxId}/download`).buffer(true).parse(binario);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(res.headers['content-disposition']).toMatch(/\.xlsx"$/);
    const corpo = res.body as Buffer;
    expect(corpo.subarray(0, 2).toString('latin1')).toBe('PK');

    const wb = new Workbook();
    await wb.xlsx.load(corpo as unknown as ArrayBuffer);
    expect(wb.getWorksheet('Resumo')).toBeDefined();
    const ws = wb.getWorksheet('Receitas do período');
    expect(ws).toBeDefined();
    expect(ws?.getRow(1).getCell(1).value).toBe('Altus Finance');
    expect(ws?.getRow(6).getCell(1).value).toBe('Data');
    const primeira = ws?.getRow(7);
    expect(primeira?.getCell(1).value).toBeInstanceOf(Date);
    expect((primeira?.getCell(1).value as Date).toISOString().slice(0, 10)).toBe('2092-01-05');
    expect(primeira?.getCell(6).value).toBe(1000);
    expect(ws?.views[0]).toMatchObject({ state: 'frozen', ySplit: 6 });

    const log = await prisma.auditLog.findFirst({ where: { entidade: 'Report', entidadeId: String(xlsxId), acao: 'EXPORTACAO' } });
    expect(log?.usuarioId).toBe(gestor.id);
  });

  it('Financeiro não aprova (403); Gestor vê podeDecidir e aprova; decisão é definitiva', async () => {
    expect((await finAgent.post(`/api/reports/${dreId}/aprovar`)).status).toBe(403);
    expect((await finAgent.post(`/api/reports/${dreId}/rejeitar`).send({ motivo: 'Teste' })).status).toBe(403);

    const lista = await gestorAgent.get('/api/reports').query({ status: 'AGUARDANDO_APROVACAO', porPagina: 50 });
    expect(lista.body.itens.find((r: { id: number }) => r.id === dreId)).toMatchObject({ podeDecidir: true });

    const ok = await gestorAgent.post(`/api/reports/${dreId}/aprovar`);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: 'APROVADO', decididoPor: { id: gestor.id }, motivoRejeicao: null, podeDecidir: false });
    expect(ok.body.decididoEm).toEqual(expect.any(String));

    const log = await prisma.auditLog.findFirst({ where: { entidade: 'Report', entidadeId: String(dreId), acao: 'APROVACAO' } });
    expect(log?.usuarioId).toBe(gestor.id);

    const denovo = await gestorAgent.post(`/api/reports/${dreId}/aprovar`);
    expect(denovo.status).toBe(409);
    expect(denovo.body.error.code).toBe('REPORT_ALREADY_DECIDED');
    expect((await adminAgent.post(`/api/reports/${dreId}/rejeitar`).send({ motivo: 'Mudou de ideia' })).status).toBe(409);

    expect((await finAgent.get(`/api/reports/${dreId}/download`).buffer(true).parse(binario)).status).toBe(200);
  });

  it('ninguém aprova o próprio relatório; Admin aprova o do Gestor', async () => {
    const criado = await gestorAgent.post('/api/reports').send({ tipo: 'COMPARATIVO_MENSAL', de: '2092-01-01', ate: '2092-03-31', formato: 'XLSX' });
    expect(criado.status).toBe(201);
    expect(criado.body.podeDecidir).toBe(false);
    doGestorId = criado.body.id;

    const proprio = await gestorAgent.post(`/api/reports/${doGestorId}/aprovar`);
    expect(proprio.status).toBe(403);
    expect(proprio.body.error.code).toBe('SELF_APPROVAL_NOT_ALLOWED');

    const admin = await adminAgent.post(`/api/reports/${doGestorId}/aprovar`);
    expect(admin.status).toBe(200);
    expect(admin.body.status).toBe('APROVADO');
  });

  it('rejeição exige motivo, grava o motivo e bloqueia o download', async () => {
    const semMotivo = await gestorAgent.post(`/api/reports/${xlsxId}/rejeitar`).send({});
    expect(semMotivo.status).toBe(400);
    expect(semMotivo.body.error.details[0].campo).toBe('motivo');
    expect((await gestorAgent.post(`/api/reports/${xlsxId}/rejeitar`).send({ motivo: '  ' })).status).toBe(400);

    const res = await gestorAgent.post(`/api/reports/${xlsxId}/rejeitar`).send({ motivo: 'Faltou a categoria Serviços.' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'REJEITADO', motivoRejeicao: 'Faltou a categoria Serviços.', podeBaixar: false });

    const log = await prisma.auditLog.findFirst({ where: { entidade: 'Report', entidadeId: String(xlsxId), acao: 'REJEICAO' } });
    expect(log?.usuarioId).toBe(gestor.id);

    expect((await gestorAgent.post(`/api/reports/${xlsxId}/aprovar`)).status).toBe(409);
    const download = await finAgent.get(`/api/reports/${xlsxId}/download`);
    expect(download.status).toBe(409);
    expect(download.body.error.code).toBe('REPORT_REJECTED');

    const rejeitados = await finAgent.get('/api/reports').query({ status: 'REJEITADO', porPagina: 50 });
    expect(rejeitados.body.itens.map((r: { id: number }) => r.id)).toContain(xlsxId);
    expect(rejeitados.body.itens.every((r: { status: string }) => r.status === 'REJEITADO')).toBe(true);
  });

  it('404 para relatório inexistente; histórico do mais recente para o mais antigo', async () => {
    expect((await finAgent.get('/api/reports/2147483000')).status).toBe(404);
    expect((await finAgent.get('/api/reports/2147483000/download')).status).toBe(404);
    expect((await gestorAgent.post('/api/reports/2147483000/aprovar')).status).toBe(404);

    const lista = await finAgent.get('/api/reports').query({ porPagina: 50 });
    const nossos = (lista.body.itens as Array<{ id: number }>).map((r) => r.id).filter((id) => [dreId, xlsxId, doGestorId].includes(id));
    expect(nossos).toEqual([doGestorId, xlsxId, dreId]);
  });
});
