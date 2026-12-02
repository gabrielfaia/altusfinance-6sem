import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { authenticator } from 'otplib';
import { Perfil, Prisma, StatusConta, TipoConta, TipoMovimentacao, type Category, type TipoMeta, type User } from '@prisma/client';
import { createApp } from '../src/server/app';
import { prisma } from '../src/server/lib/prisma';
import { cifrarSegredo, gerarSegredoTotp } from '../src/server/modules/auth/mfa';
import { CalculadoraMetas, obterIndicadores } from '../src/server/modules/goals/goals.calculo';
import { avaliarSituacao, janela, periodoAnterior, REGRAS_TIPO, tipoPeriodo, trechoComparavel } from '../src/server/modules/goals/goals.regras';

const DOMINIO = '@vitest.altus.local';
const SENHA = 'SenhaDeTeste#2026';
const RUN = randomUUID().slice(0, 8);
const PREFIXO_CATEGORIA = 'Vitest Meta ';

const app = createApp();
type Agent = ReturnType<typeof request.agent>;

let fin: User;
let gestor: User;
let finAgent: Agent;
let gestorAgent: Agent;
let adminAgent: Agent;
const cat: Record<string, Category> = {};

const D = (v: string | number) => new Prisma.Decimal(v);
const dt = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const c = (nome: string) => cat[nome] as Category;

async function limpar(): Promise<void> {
  await prisma.goal.deleteMany({ where: { criadoPor: { email: { endsWith: DOMINIO } } } });
  await prisma.account.deleteMany({ where: { criadoPor: { email: { endsWith: DOMINIO } } } });
  await prisma.report.deleteMany({ where: { geradoPor: { email: { endsWith: DOMINIO } } } });
  await prisma.auditLog.deleteMany({ where: { usuarioEmail: { endsWith: DOMINIO } } });
  await prisma.transaction.deleteMany({ where: { criadoPor: { email: { endsWith: DOMINIO } } } });
  await prisma.category.deleteMany({ where: { nome: { startsWith: PREFIXO_CATEGORIA } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: DOMINIO } } });
}

async function criarUsuario(perfil: Perfil, senhaHash: string): Promise<User> {
  return prisma.user.create({
    data: { nome: `Teste ${perfil}`, email: `meta-${perfil.toLowerCase()}-${randomUUID().slice(0, 8)}${DOMINIO}`, senhaHash, perfil },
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
    data: { tipo: categoria.tipo, valor: D(valor), data: dt(data), descricao: `Meta ${RUN}`, categoriaId: categoria.id, criadoPorId: fin.id, ...extra },
  });
}

async function contaReceber(vencimento: string, valor: string, pago = false) {
  await prisma.account.create({
    data: {
      tipo: TipoConta.RECEBER,
      descricao: `Meta ${RUN}`,
      contraparte: `Cliente ${RUN}`,
      valor: D(valor),
      vencimento: dt(vencimento),
      criadoPorId: fin.id,
      ...(pago ? { status: StatusConta.PAGO, pagoEm: dt(vencimento) } : {}),
    },
  });
}

interface Corpo {
  titulo?: string;
  tipo: TipoMeta | string;
  valorAlvo: string | number;
  periodoInicio: string;
  periodoFim: string;
  categoriaId?: number | null;
  descricao?: string | null;
}

const corpo = (b: Corpo) => ({ titulo: `Meta ${RUN}`, ...b });
const criar = (agent: Agent, b: Corpo) => agent.post('/api/goals').send(corpo(b));

/** Cria pela API (Gestor) e devolve o progresso calculado. */
async function progressoDe(b: Corpo) {
  const res = await criar(gestorAgent, b);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.progresso as {
    fase: string;
    realizado: string | null;
    esperado: string | null;
    percentual: number | null;
    modo: string;
    situacao: string;
    comparacao: { de: string; ate: string } | null;
    componentes: Array<{ rotulo: string; valor: string | null }>;
  };
}

const campo = (res: request.Response) => (res.body.error.details as Array<{ campo: string }>).map((d) => d.campo);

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
    ['Extra', TipoMovimentacao.DESPESA],
  ];
  for (const [nome, tipo] of novas) {
    cat[nome] = await prisma.category.create({ data: { nome: `${PREFIXO_CATEGORIA}${nome} ${RUN}`, tipo } });
  }

  // 2001-01: receitas 2000,00 (2) · despesas 1000,00 (Folha 600, Impostos 100, Fornecedores 300)
  await transacao('2001-01-10', c('Vendas'), '1000.00');
  await transacao('2001-01-20', c('Servicos'), '1000.00');
  await transacao('2001-01-05', c('Folha'), '600.00');
  await transacao('2001-01-15', c('Impostos'), '100.00');
  await transacao('2001-01-12', c('Fornecedores'), '300.00');
  // 2001-02: receitas 3000,00 (Vendas 2500 + Serviços 500) · despesas 2200,00
  await transacao('2001-02-10', c('Vendas'), '2000.00');
  await transacao('2001-02-15', c('Vendas'), '500.00');
  await transacao('2001-02-20', c('Servicos'), '500.00');
  await transacao('2001-02-15', c('Impostos'), '300.00');
  await transacao('2001-02-12', c('Fornecedores'), '600.00');
  await transacao('2001-02-05', c('Folha'), '800.00');
  await transacao('2001-02-01', c('Aluguel'), '400.00');
  await transacao('2001-02-18', c('Marketing'), '100.00');
  await transacao('2001-02-25', c('Vendas'), '9999.00', { excluidoEm: new Date() }); // excluída: nunca entra
  // 2001-03: sem movimento

  // Inadimplência 2001-02 (hoje real ≫ 2001): 1000 vencido + 3000 recebido → 25%
  await contaReceber('2001-02-10', '1000.00');
  await contaReceber('2001-02-20', '3000.00', true);

  // 2093: "hoje" simulado em 2093-04-10 (10 de 30 dias de abril decorridos)
  await transacao('2093-03-05', c('Vendas'), '1000.00');
  await transacao('2093-03-20', c('Vendas'), '5000.00'); // fora do trecho comparável (1–10/03)
  await transacao('2093-04-03', c('Vendas'), '1000.00');
  await transacao('2093-04-08', c('Vendas'), '500.00');
  await transacao('2093-04-05', c('Folha'), '900.00');
  await contaReceber('2093-04-05', '400.00'); // vencida em 10/04
  await contaReceber('2093-04-02', '600.00', true); // recebida
  await contaReceber('2093-04-20', '1000.00'); // a vencer: fora da base
});

afterAll(async () => {
  await limpar();
  await prisma.$disconnect();
});

describe('Metas: regras puras', () => {
  const faturamento = REGRAS_TIPO.FATURAMENTO;
  const teto = REGRAS_TIPO.TETO_DESPESAS;
  const margem = REGRAS_TIPO.MARGEM_LUCRO;
  const inad = REGRAS_TIPO.INADIMPLENCIA;
  const andamento = (fracao: number) => ({ fase: 'ANDAMENTO' as const, fracao });

  it('janela: futura, em andamento (fração com hoje incluído) e encerrada', () => {
    expect(janela(dt('2026-12-01'), dt('2026-12-31'), dt('2026-11-12'))).toMatchObject({ fase: 'FUTURA', corte: null, fracao: 0 });
    expect(janela(dt('2026-11-01'), dt('2026-11-30'), dt('2026-11-12'))).toMatchObject({ fase: 'ANDAMENTO', dias: 30, diasDecorridos: 12, fracao: 0.4 });
    expect(janela(dt('2026-10-01'), dt('2026-10-31'), dt('2026-11-12'))).toMatchObject({ fase: 'ENCERRADA', diasDecorridos: 31, fracao: 1 });
  });

  it('período anterior: meses inteiros, trimestre, intervalo livre e trecho comparável', () => {
    const iso = (p: { de: Date; ate: Date }) => [p.de.toISOString().slice(0, 10), p.ate.toISOString().slice(0, 10)];
    expect(iso(periodoAnterior(dt('2026-10-01'), dt('2026-12-31')))).toEqual(['2026-07-01', '2026-09-30']);
    expect(iso(periodoAnterior(dt('2026-03-01'), dt('2026-03-31')))).toEqual(['2026-02-01', '2026-02-28']);
    expect(iso(periodoAnterior(dt('2026-03-10'), dt('2026-03-19')))).toEqual(['2026-02-28', '2026-03-09']);
    expect(iso(trechoComparavel(periodoAnterior(dt('2026-03-01'), dt('2026-03-31')), 31))).toEqual(['2026-02-01', '2026-02-28']);
    expect(tipoPeriodo(dt('2026-10-01'), dt('2026-10-31'))).toBe('MENSAL');
    expect(tipoPeriodo(dt('2026-10-01'), dt('2026-12-31'))).toBe('TRIMESTRAL');
    expect(tipoPeriodo(dt('2026-01-01'), dt('2026-12-31'))).toBe('ANUAL');
    expect(tipoPeriodo(dt('2026-02-01'), dt('2026-04-30'))).toBe('PERSONALIZADO');
  });

  it('situação: encerrada, pró-rata "acima de" e "abaixo de", taxas com 10% de folga', () => {
    const s = (regra: typeof faturamento, alvo: number, realizado: number | null, j: { fase: 'FUTURA' | 'ANDAMENTO' | 'ENCERRADA'; fracao: number }) =>
      avaliarSituacao({ regra, alvo: D(alvo), realizado: realizado === null ? null : D(realizado), janela: j });

    expect(s(faturamento, 100, null, { fase: 'FUTURA', fracao: 0 })).toBe('FUTURA');
    expect(s(margem, 30, null, andamento(0.5))).toBe('SEM_DADOS');
    expect(s(faturamento, 100, 100, { fase: 'ENCERRADA', fracao: 1 })).toBe('ATINGIDA');
    expect(s(faturamento, 100, 99.99, { fase: 'ENCERRADA', fracao: 1 })).toBe('NAO_ATINGIDA');
    expect(s(teto, 100, 100, { fase: 'ENCERRADA', fracao: 1 })).toBe('ATINGIDA');
    expect(s(teto, 100, 100.01, { fase: 'ENCERRADA', fracao: 1 })).toBe('NAO_ATINGIDA');

    // Receita: alvo 1000, metade do período → pró-rata 500; no ritmo a partir de 450
    expect(s(faturamento, 1000, 450, andamento(0.5))).toBe('NO_RITMO');
    expect(s(faturamento, 1000, 449.99, andamento(0.5))).toBe('EM_RISCO');
    expect(s(faturamento, 1000, 1000, andamento(0.5))).toBe('ATINGIDA');
    expect(s(REGRAS_TIPO.LUCRO, 1000, 1000, andamento(0.5))).toBe('NO_RITMO'); // lucro ainda pode cair

    // Teto (lógica invertida): alvo 1000, metade → até 550 no ritmo; acima do teto = não atingida
    expect(s(teto, 1000, 550, andamento(0.5))).toBe('NO_RITMO');
    expect(s(teto, 1000, 550.01, andamento(0.5))).toBe('EM_RISCO');
    expect(s(teto, 1000, 1000.01, andamento(0.5))).toBe('NAO_ATINGIDA');

    // Taxas: valor atual vs. alvo (margem ≥ 90% do alvo; inadimplência ≤ 110% do limite)
    expect(s(margem, 35, 34.1, andamento(0.3))).toBe('NO_RITMO');
    expect(s(margem, 35, 31.4, andamento(0.3))).toBe('EM_RISCO');
    expect(s(inad, 5, 5.5, andamento(0.3))).toBe('NO_RITMO');
    expect(s(inad, 5, 8.2, andamento(0.3))).toBe('EM_RISCO');
  });
});

describe('Metas: acesso e permissões', () => {
  it('sem sessão → 401', async () => {
    expect((await request(app).get('/api/goals')).status).toBe(401);
    expect((await request(app).get('/api/goals/indicadores')).status).toBe(401);
    expect((await request(app).post('/api/goals').send(corpo({ tipo: 'FATURAMENTO', valorAlvo: '1', periodoInicio: '2001-02-01', periodoFim: '2001-02-28' }))).status).toBe(401);
  });

  it('Financeiro só visualiza: GET 200; criar/editar/arquivar 403', async () => {
    const lista = await finAgent.get('/api/goals');
    expect(lista.status).toBe(200);
    expect(lista.headers['cache-control']).toContain('no-store');
    expect((await finAgent.get('/api/goals/indicadores')).status).toBe(200);

    const negado = await criar(finAgent, { tipo: 'FATURAMENTO', valorAlvo: '1000', periodoInicio: '2001-02-01', periodoFim: '2001-02-28' });
    expect(negado.status).toBe(403);

    const criada = await criar(gestorAgent, { tipo: 'FATURAMENTO', valorAlvo: '1000', periodoInicio: '2001-02-01', periodoFim: '2001-02-28' });
    const id = criada.body.id as number;
    expect((await finAgent.get(`/api/goals/${id}`)).status).toBe(200);
    expect((await finAgent.put(`/api/goals/${id}`).send(corpo({ tipo: 'FATURAMENTO', valorAlvo: '2', periodoInicio: '2001-02-01', periodoFim: '2001-02-28' }))).status).toBe(403);
    expect((await finAgent.post(`/api/goals/${id}/arquivar`)).status).toBe(403);
    expect((await finAgent.post(`/api/goals/${id}/reativar`)).status).toBe(403);
  });

  it('Administrador também gerencia', async () => {
    const res = await criar(adminAgent, { tipo: 'LUCRO', valorAlvo: '10.00', periodoInicio: '2001-02-01', periodoFim: '2001-02-28' });
    expect(res.status).toBe(201);
  });
});

describe('Metas: CRUD e auditoria', () => {
  it('cria com unidade/sentido derivados do tipo e audita CRIACAO', async () => {
    const res = await criar(gestorAgent, {
      titulo: `  Teto de marketing ${RUN}  `,
      tipo: 'TETO_DESPESAS',
      valorAlvo: '150',
      periodoInicio: '2001-02-01',
      periodoFim: '2001-02-28',
      categoriaId: c('Marketing').id,
      descricao: 'Campanhas pausadas',
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      titulo: `Teto de marketing ${RUN}`,
      tipo: 'TETO_DESPESAS',
      unidade: 'MOEDA',
      sentido: 'MENOR_MELHOR',
      valorAlvo: '150.00',
      categoria: { id: c('Marketing').id, tipo: 'DESPESA' },
      periodo: { de: '2001-02-01', ate: '2001-02-28', rotulo: 'Fevereiro/2001', tipo: 'MENSAL' },
      ativa: true,
      descricao: 'Campanhas pausadas',
      criadoPor: { id: gestor.id },
    });
    const log = await prisma.auditLog.findFirst({ where: { entidade: 'Goal', entidadeId: String(res.body.id), acao: 'CRIACAO' } });
    expect(log?.usuarioId).toBe(gestor.id);
    expect(log?.dadosDepois).toMatchObject({ valorAlvo: '150.00', categoriaId: c('Marketing').id, periodoInicio: '2001-02-01', ativa: true });
  });

  it('edita (PUT) com antes/depois; arquiva e reativa (idempotente) com auditoria', async () => {
    const criada = await criar(gestorAgent, { tipo: 'FATURAMENTO', valorAlvo: '2500', periodoInicio: '2001-02-01', periodoFim: '2001-02-28' });
    const id = criada.body.id as number;

    const editada = await gestorAgent.put(`/api/goals/${id}`).send(corpo({ titulo: `Editada ${RUN}`, tipo: 'MARGEM_LUCRO', valorAlvo: '25', periodoInicio: '2001-02-01', periodoFim: '2001-02-28' }));
    expect(editada.status).toBe(200);
    expect(editada.body).toMatchObject({ titulo: `Editada ${RUN}`, tipo: 'MARGEM_LUCRO', unidade: 'PERCENTUAL', sentido: 'MAIOR_MELHOR', valorAlvo: '25.00' });
    const edicao = await prisma.auditLog.findFirst({ where: { entidade: 'Goal', entidadeId: String(id), acao: 'EDICAO' } });
    expect(edicao?.dadosAntes).toMatchObject({ tipo: 'FATURAMENTO', valorAlvo: '2500.00' });
    expect(edicao?.dadosDepois).toMatchObject({ tipo: 'MARGEM_LUCRO', valorAlvo: '25.00' });

    const arquivada = await gestorAgent.post(`/api/goals/${id}/arquivar`);
    expect(arquivada.status).toBe(200);
    expect(arquivada.body.ativa).toBe(false);
    expect((await gestorAgent.post(`/api/goals/${id}/arquivar`)).status).toBe(200); // idempotente
    expect(await prisma.auditLog.count({ where: { entidade: 'Goal', entidadeId: String(id), acao: 'DESATIVACAO' } })).toBe(1);

    const ativas = await gestorAgent.get('/api/goals').query({ de: '2001-02-01', ate: '2001-02-28' });
    expect(ativas.body.itens.map((m: { id: number }) => m.id)).not.toContain(id);
    const arquivadas = await gestorAgent.get('/api/goals').query({ status: 'ARQUIVADAS', de: '2001-02-01', ate: '2001-02-28' });
    expect(arquivadas.body.itens.map((m: { id: number }) => m.id)).toContain(id);

    const reativada = await gestorAgent.post(`/api/goals/${id}/reativar`);
    expect(reativada.body.ativa).toBe(true);
    expect(await prisma.auditLog.count({ where: { entidade: 'Goal', entidadeId: String(id), acao: 'REATIVACAO' } })).toBe(1);
    expect(await prisma.goal.count({ where: { id } })).toBe(1);
  });

  it('404 para meta inexistente', async () => {
    expect((await gestorAgent.get('/api/goals/2147483000')).status).toBe(404);
    expect((await gestorAgent.put('/api/goals/2147483000').send(corpo({ tipo: 'LUCRO', valorAlvo: '1', periodoInicio: '2001-02-01', periodoFim: '2001-02-28' }))).status).toBe(404);
    expect((await gestorAgent.post('/api/goals/2147483000/arquivar')).status).toBe(404);
  });

  it('filtros da lista: tipo, período (sobreposição) e situação; resumo por situação', async () => {
    const res = await gestorAgent.get('/api/goals').query({ tipo: 'TETO_DESPESAS', de: '2001-02-01', ate: '2001-02-28' });
    expect(res.status).toBe(200);
    expect(res.body.itens.length).toBeGreaterThan(0);
    expect(res.body.itens.every((m: { tipo: string }) => m.tipo === 'TETO_DESPESAS')).toBe(true);
    const atingidas = await gestorAgent.get('/api/goals').query({ situacao: 'ATINGIDA', de: '2001-01-01', ate: '2001-12-31' });
    expect(atingidas.body.itens.every((m: { progresso: { situacao: string } }) => m.progresso.situacao === 'ATINGIDA')).toBe(true);
    expect(atingidas.body.resumo.ATINGIDA).toBe(atingidas.body.itens.length);
    expect((await gestorAgent.get('/api/goals').query({ situacao: 'XYZ' })).status).toBe(400);
    expect((await gestorAgent.get('/api/goals').query({ de: '2001-03-01', ate: '2001-02-01' })).status).toBe(400);
  });

  it('categoria usada por uma meta não pode ser excluída (409)', async () => {
    const res = await criar(gestorAgent, { tipo: 'TETO_DESPESAS', valorAlvo: '10', periodoInicio: '2001-02-01', periodoFim: '2001-02-28', categoriaId: c('Extra').id });
    expect(res.status).toBe(201);
    const del = await finAgent.delete(`/api/categories/${c('Extra').id}`);
    expect(del.status).toBe(409);
    expect(del.body.error.code).toBe('CATEGORY_IN_USE');
    expect(del.body.error.details).toMatchObject({ metas: 1 });
  });
});

describe('Metas: validação', () => {
  const base = { tipo: 'FATURAMENTO', valorAlvo: '100', periodoInicio: '2001-02-01', periodoFim: '2001-02-28' } as const;

  it('valor-alvo > 0 e percentuais dentro dos limites', async () => {
    for (const valorAlvo of ['0', '0.00', '-5', 'abc', '']) {
      const res = await criar(gestorAgent, { ...base, valorAlvo });
      expect(res.status, valorAlvo).toBe(400);
      expect(campo(res)).toContain('valorAlvo');
    }
    const margem = await criar(gestorAgent, { ...base, tipo: 'MARGEM_LUCRO', valorAlvo: '100.01' });
    expect(margem.status).toBe(400);
    expect(campo(margem)).toContain('valorAlvo');
    expect((await criar(gestorAgent, { ...base, tipo: 'INADIMPLENCIA', valorAlvo: '101' })).status).toBe(400);
    expect((await criar(gestorAgent, { ...base, tipo: 'CRESCIMENTO_RECEITA', valorAlvo: '150' })).status).toBe(201); // até 1000%
    expect((await criar(gestorAgent, { ...base, tipo: 'CRESCIMENTO_RECEITA', valorAlvo: '1000.01' })).status).toBe(400);
  });

  it('título, tipo e período válidos (fim ≥ início, máx. 366 dias, data real)', async () => {
    expect(campo(await criar(gestorAgent, { ...base, titulo: '   ' }))).toContain('titulo');
    expect(campo(await criar(gestorAgent, { ...base, tipo: 'OUTRO' }))).toContain('tipo');
    expect(campo(await criar(gestorAgent, { ...base, tipo: 'XYZ' }))).toContain('tipo');
    expect(campo(await criar(gestorAgent, { ...base, periodoInicio: '2001-03-01', periodoFim: '2001-02-01' }))).toContain('periodoFim');
    expect(campo(await criar(gestorAgent, { ...base, periodoInicio: '2001-01-01', periodoFim: '2002-01-02' }))).toContain('periodoFim'); // 367 dias
    expect((await criar(gestorAgent, { ...base, periodoInicio: '2001-01-01', periodoFim: '2001-12-31' })).status).toBe(201);
    expect(campo(await criar(gestorAgent, { ...base, periodoInicio: '2001-02-30' }))).toContain('periodoInicio');
    expect(campo(await criar(gestorAgent, { ...base, periodoFim: '' }))).toContain('periodoFim');
  });

  it('categoria: só nos tipos que aceitam, do tipo certo e existente', async () => {
    const despesaEmReceita = await criar(gestorAgent, { ...base, categoriaId: c('Folha').id });
    expect(despesaEmReceita.status).toBe(400);
    expect(campo(despesaEmReceita)).toContain('categoriaId');
    expect(campo(await criar(gestorAgent, { ...base, tipo: 'TETO_DESPESAS', categoriaId: c('Vendas').id }))).toContain('categoriaId');
    expect(campo(await criar(gestorAgent, { ...base, tipo: 'MARGEM_LUCRO', valorAlvo: '10', categoriaId: c('Vendas').id }))).toContain('categoriaId');
    expect(campo(await criar(gestorAgent, { ...base, categoriaId: 2_147_483_000 }))).toContain('categoriaId');
  });
});

describe('Metas: realizado e situação (períodos encerrados, pela API)', () => {
  const fev = { periodoInicio: '2001-02-01', periodoFim: '2001-02-28' };

  it('Receita mínima: total e por categoria', async () => {
    expect(await progressoDe({ tipo: 'FATURAMENTO', valorAlvo: '2500', ...fev })).toMatchObject({
      fase: 'ENCERRADA',
      realizado: '3000.00',
      esperado: null,
      percentual: 120,
      modo: 'ATINGIMENTO',
      situacao: 'ATINGIDA',
    });
    expect(await progressoDe({ tipo: 'FATURAMENTO', valorAlvo: '3000', categoriaId: c('Vendas').id, ...fev })).toMatchObject({
      realizado: '2500.00',
      percentual: 83.3,
      situacao: 'NAO_ATINGIDA',
    });
  });

  it('Teto de despesas ("abaixo de"): consumo do teto, total e por categoria', async () => {
    expect(await progressoDe({ tipo: 'TETO_DESPESAS', valorAlvo: '2000', ...fev })).toMatchObject({
      realizado: '2200.00',
      percentual: 110,
      modo: 'CONSUMO',
      situacao: 'NAO_ATINGIDA',
    });
    expect(await progressoDe({ tipo: 'TETO_DESPESAS', valorAlvo: '150', categoriaId: c('Marketing').id, ...fev })).toMatchObject({
      realizado: '100.00',
      percentual: 66.7,
      situacao: 'ATINGIDA',
    });
  });

  it('Lucro e margem (margem sem receita → sem dados)', async () => {
    expect(await progressoDe({ tipo: 'LUCRO', valorAlvo: '1000', ...fev })).toMatchObject({ realizado: '800.00', percentual: 80, situacao: 'NAO_ATINGIDA' });
    const margem = await progressoDe({ tipo: 'MARGEM_LUCRO', valorAlvo: '25', ...fev });
    expect(margem).toMatchObject({ realizado: '26.7', percentual: 106.8, situacao: 'ATINGIDA' });
    expect(margem.componentes.map((x) => x.valor)).toEqual(['3000.00', '2200.00', '800.00']);
    expect(await progressoDe({ tipo: 'MARGEM_LUCRO', valorAlvo: '25', periodoInicio: '2001-03-01', periodoFim: '2001-03-31' })).toMatchObject({
      realizado: null,
      percentual: null,
      situacao: 'SEM_DADOS',
    });
  });

  it('Crescimento da receita: mês e bimestre vs. período anterior; anterior zero não divide por zero', async () => {
    expect(await progressoDe({ tipo: 'CRESCIMENTO_RECEITA', valorAlvo: '40', ...fev })).toMatchObject({
      realizado: '50.0',
      situacao: 'ATINGIDA',
      comparacao: { de: '2001-01-01', ate: '2001-01-31' },
    });
    // fev+mar (3000) vs. dez/2000+jan/2001 (2000)
    expect(await progressoDe({ tipo: 'CRESCIMENTO_RECEITA', valorAlvo: '60', periodoInicio: '2001-02-01', periodoFim: '2001-03-31' })).toMatchObject({
      realizado: '50.0',
      percentual: 83.3,
      situacao: 'NAO_ATINGIDA',
      comparacao: { de: '2000-12-01', ate: '2001-01-31' },
    });
    expect(await progressoDe({ tipo: 'CRESCIMENTO_RECEITA', valorAlvo: '10', periodoInicio: '2001-01-01', periodoFim: '2001-01-31' })).toMatchObject({
      realizado: null,
      situacao: 'SEM_DADOS',
    });
  });

  it('Limite de inadimplência (mesma taxa do relatório): acima e abaixo do limite', async () => {
    const acima = await progressoDe({ tipo: 'INADIMPLENCIA', valorAlvo: '5', ...fev });
    expect(acima).toMatchObject({ realizado: '25.0', percentual: 20, modo: 'ATINGIMENTO', situacao: 'NAO_ATINGIDA' });
    expect(acima.componentes.map((x) => x.valor)).toEqual(['1000.00', '4000.00']);
    expect(await progressoDe({ tipo: 'INADIMPLENCIA', valorAlvo: '30', ...fev })).toMatchObject({ percentual: 100, situacao: 'ATINGIDA' });
  });

  it('Período futuro: situação FUTURA, sem realizado', async () => {
    expect(await progressoDe({ tipo: 'FATURAMENTO', valorAlvo: '1000', periodoInicio: '2093-06-01', periodoFim: '2093-06-30' })).toMatchObject({
      fase: 'FUTURA',
      realizado: null,
      percentual: null,
      situacao: 'FUTURA',
    });
  });
});

describe('Metas: períodos em andamento (hoje simulado em 10/04/2093)', () => {
  const agora = new Date('2093-04-10T15:00:00.000Z'); // 12h em São Paulo
  const abril = { periodoInicio: dt('2093-04-01'), periodoFim: dt('2093-04-30'), categoriaId: null };
  const calc = () => new CalculadoraMetas(agora);
  const meta = (tipo: TipoMeta, alvo: string) => ({ ...abril, tipo, valorAlvo: D(alvo) });

  it('Receita: pró-rata (10/30 do alvo) decide no ritmo / em risco; alvo já batido = atingida', async () => {
    const k = calc();
    expect(await k.progresso(meta('FATURAMENTO', '4000'))).toMatchObject({
      fase: 'ANDAMENTO',
      referencia: '2093-04-10',
      diasDecorridos: 10,
      dias: 30,
      realizado: '1500.00',
      esperado: '1333.33',
      percentual: 37.5,
      situacao: 'NO_RITMO',
    });
    expect(await k.progresso(meta('FATURAMENTO', '6000'))).toMatchObject({ esperado: '2000.00', situacao: 'EM_RISCO' });
    expect(await k.progresso(meta('FATURAMENTO', '1200'))).toMatchObject({ percentual: 125, situacao: 'ATINGIDA' });
  });

  it('Teto (lógica invertida): no ritmo, em risco e estourado', async () => {
    const k = calc();
    expect(await k.progresso(meta('TETO_DESPESAS', '3000'))).toMatchObject({ realizado: '900.00', esperado: '1000.00', percentual: 30, modo: 'CONSUMO', situacao: 'NO_RITMO' });
    expect(await k.progresso(meta('TETO_DESPESAS', '2000'))).toMatchObject({ situacao: 'EM_RISCO' });
    expect(await k.progresso(meta('TETO_DESPESAS', '800'))).toMatchObject({ percentual: 112.5, situacao: 'NAO_ATINGIDA' });
  });

  it('Lucro, margem, crescimento (trecho comparável) e inadimplência', async () => {
    const k = calc();
    expect(await k.progresso(meta('LUCRO', '500'))).toMatchObject({ realizado: '600.00', situacao: 'NO_RITMO' });
    expect(await k.progresso(meta('MARGEM_LUCRO', '45'))).toMatchObject({ realizado: '40.0', esperado: null, situacao: 'EM_RISCO' });
    expect(await k.progresso(meta('MARGEM_LUCRO', '44'))).toMatchObject({ situacao: 'NO_RITMO' });
    expect(await k.progresso(meta('CRESCIMENTO_RECEITA', '10'))).toMatchObject({
      realizado: '50.0',
      situacao: 'NO_RITMO',
      comparacao: { de: '2093-03-01', ate: '2093-03-10' },
    });
    expect(await k.progresso(meta('INADIMPLENCIA', '50'))).toMatchObject({ realizado: '40.0', percentual: 100, situacao: 'NO_RITMO' });
    expect(await k.progresso(meta('INADIMPLENCIA', '20'))).toMatchObject({ percentual: 50, situacao: 'EM_RISCO' });
  });
});

describe('Indicadores de desempenho', () => {
  it('mês encerrado: lucratividade, crescimento, variação, ponto de equilíbrio e ticket médio', async () => {
    const res = await gestorAgent.get('/api/goals/indicadores').query({ mes: '2001-02' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      mes: '2001-02',
      periodo: { de: '2001-02-01', ate: '2001-02-28' },
      referencia: '2001-02-28',
      parcial: false,
      comparacao: { de: '2001-01-01', ate: '2001-01-31' },
      receitas: { valor: '3000.00', quantidade: 3 },
      despesas: { valor: '2200.00', quantidade: 5 },
      resultado: '800.00',
      anterior: { receitas: '2000.00', despesas: '1000.00' },
      lucratividade: 26.7,
      rentabilidade: { disponivel: false, valor: null },
      crescimentoReceita: 50,
      variacaoDespesas: 120,
      // variáveis = Impostos 300 + Fornecedores 600; fixos = 2200 − 900 = 1300
      pontoEquilibrio: { valor: '1857.14', custosFixos: '1300.00', custosVariaveis: '900.00', margemContribuicao: 70, margemSeguranca: 38.1 },
      ticketMedio: '1000.00',
    });
  });

  it('sem receita no mês e mês anterior zerado (sem divisão por zero)', async () => {
    const marco = await finAgent.get('/api/goals/indicadores').query({ mes: '2001-03' });
    expect(marco.body).toMatchObject({ lucratividade: null, crescimentoReceita: -100, ticketMedio: null, pontoEquilibrio: { valor: null, margemSeguranca: null } });
    const janeiro = await finAgent.get('/api/goals/indicadores').query({ mes: '2001-01' });
    expect(janeiro.body).toMatchObject({ crescimentoReceita: null, variacaoDespesas: null, receitas: { valor: '2000.00' } });
    expect((await finAgent.get('/api/goals/indicadores').query({ mes: '2001-13' })).status).toBe(400);
  });

  it('mês corrente: compara com o mesmo trecho do mês anterior', async () => {
    const ind = await obterIndicadores(dt('2093-04-01'), new Date('2093-04-10T15:00:00.000Z'));
    expect(ind).toMatchObject({
      referencia: '2093-04-10',
      parcial: true,
      comparacao: { de: '2093-03-01', ate: '2093-03-10' },
      receitas: { valor: '1500.00', quantidade: 2 },
      crescimentoReceita: 50,
      variacaoDespesas: null,
      ticketMedio: '750.00',
      pontoEquilibrio: { valor: '900.00', custosVariaveis: '0.00', margemSeguranca: 40 },
    });
  });
});
