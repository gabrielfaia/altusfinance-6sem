// Seed de desenvolvimento, idempotente. Senhas vêm das variáveis SEED_* do .env.
import {
  FormaPagamento,
  PrismaClient,
  Perfil,
  Periodicidade,
  Prisma,
  SentidoMeta,
  StatusConta,
  TipoConta,
  TipoMeta,
  TipoMovimentacao,
  UnidadeMeta,
} from '@prisma/client';
import bcrypt from 'bcryptjs';
import { escolherRegra, normalizarTexto } from '../src/server/modules/categories/categorization';
import { hojeData, somarDias } from '../src/server/lib/datas';

try {
  process.loadEnvFile();
} catch {
  // .env ausente: variáveis podem vir do ambiente
}

const prisma = new PrismaClient();
const BCRYPT_ROUNDS = 12;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value || value.trim() === '') {
    throw new Error(`Variável ${name} não definida. Copie .env.example para .env.`);
  }
  return value.trim();
}

const normalizar = normalizarTexto;

const usuarios: Array<{ nome: string; perfil: Perfil; emailVar: string; senhaVar: string }> = [
  { nome: 'Roberto Alves', perfil: Perfil.ADMIN, emailVar: 'SEED_ADMIN_EMAIL', senhaVar: 'SEED_ADMIN_PASSWORD' },
  { nome: 'Ana Souza', perfil: Perfil.GESTOR, emailVar: 'SEED_GESTOR_EMAIL', senhaVar: 'SEED_GESTOR_PASSWORD' },
  {
    nome: 'Carlos Lima',
    perfil: Perfil.FINANCEIRO,
    emailVar: 'SEED_FINANCEIRO_EMAIL',
    senhaVar: 'SEED_FINANCEIRO_PASSWORD',
  },
];

const categorias: Array<{ nome: string; tipo: TipoMovimentacao }> = [
  // Despesas
  { nome: 'Folha de pagamento', tipo: TipoMovimentacao.DESPESA },
  { nome: 'Aluguel e condomínio', tipo: TipoMovimentacao.DESPESA },
  { nome: 'Fornecedores', tipo: TipoMovimentacao.DESPESA },
  { nome: 'Impostos', tipo: TipoMovimentacao.DESPESA },
  { nome: 'Marketing', tipo: TipoMovimentacao.DESPESA },
  { nome: 'Utilidades', tipo: TipoMovimentacao.DESPESA },
  { nome: 'Serviços contratados', tipo: TipoMovimentacao.DESPESA },
  { nome: 'Outras despesas', tipo: TipoMovimentacao.DESPESA },
  // Receitas
  { nome: 'Vendas', tipo: TipoMovimentacao.RECEITA },
  { nome: 'Serviços', tipo: TipoMovimentacao.RECEITA },
  { nome: 'Outras receitas', tipo: TipoMovimentacao.RECEITA },
];

// Evite termos curtos que casam dentro de outras palavras (ex.: "das" em "vendas")
const regras: Array<{ palavraChave: string; categoria: string; tipo: TipoMovimentacao; prioridade?: number }> = [
  { palavraChave: 'fornecedor', categoria: 'Fornecedores', tipo: TipoMovimentacao.DESPESA },
  { palavraChave: 'aluguel', categoria: 'Aluguel e condomínio', tipo: TipoMovimentacao.DESPESA },
  { palavraChave: 'condomínio', categoria: 'Aluguel e condomínio', tipo: TipoMovimentacao.DESPESA },
  { palavraChave: 'salário', categoria: 'Folha de pagamento', tipo: TipoMovimentacao.DESPESA },
  { palavraChave: 'folha', categoria: 'Folha de pagamento', tipo: TipoMovimentacao.DESPESA },
  { palavraChave: 'simples nacional', categoria: 'Impostos', tipo: TipoMovimentacao.DESPESA, prioridade: 10 },
  { palavraChave: 'darf', categoria: 'Impostos', tipo: TipoMovimentacao.DESPESA, prioridade: 10 },
  { palavraChave: 'imposto', categoria: 'Impostos', tipo: TipoMovimentacao.DESPESA },
  { palavraChave: 'anúncio', categoria: 'Marketing', tipo: TipoMovimentacao.DESPESA },
  { palavraChave: 'marketing', categoria: 'Marketing', tipo: TipoMovimentacao.DESPESA },
  { palavraChave: 'energia', categoria: 'Utilidades', tipo: TipoMovimentacao.DESPESA },
  { palavraChave: 'água', categoria: 'Utilidades', tipo: TipoMovimentacao.DESPESA },
  { palavraChave: 'internet', categoria: 'Utilidades', tipo: TipoMovimentacao.DESPESA },
  { palavraChave: 'telefonia', categoria: 'Utilidades', tipo: TipoMovimentacao.DESPESA },
  { palavraChave: 'contabilidade', categoria: 'Serviços contratados', tipo: TipoMovimentacao.DESPESA },
  { palavraChave: 'venda', categoria: 'Vendas', tipo: TipoMovimentacao.RECEITA },
  { palavraChave: 'pedido', categoria: 'Vendas', tipo: TipoMovimentacao.RECEITA },
  { palavraChave: 'consultoria', categoria: 'Serviços', tipo: TipoMovimentacao.RECEITA },
];

// Datas fixas para o seed continuar idempotente
const R = TipoMovimentacao.RECEITA;
const D = TipoMovimentacao.DESPESA;
const F = FormaPagamento;
const transacoes: Array<{
  data: string;
  tipo: TipoMovimentacao;
  descricao: string;
  valor: string;
  categoria: string;
  forma: FormaPagamento;
}> = [
  // Maio
  { data: '2026-05-05', tipo: D, descricao: 'Salários – maio/2026', valor: '13800.00', categoria: 'Folha de pagamento', forma: F.TRANSFERENCIA },
  { data: '2026-05-10', tipo: D, descricao: 'Aluguel do escritório', valor: '6500.00', categoria: 'Aluguel e condomínio', forma: F.BOLETO },
  { data: '2026-05-12', tipo: R, descricao: 'Venda – Pedido #0961', valor: '21500.00', categoria: 'Vendas', forma: F.PIX },
  { data: '2026-05-15', tipo: D, descricao: 'Simples Nacional – DAS', valor: '3400.00', categoria: 'Impostos', forma: F.BOLETO },
  { data: '2026-05-22', tipo: R, descricao: 'Consultoria – Cliente Gama Serviços', valor: '16300.00', categoria: 'Serviços', forma: F.TRANSFERENCIA },
  { data: '2026-05-25', tipo: D, descricao: 'Energia elétrica', valor: '580.30', categoria: 'Utilidades', forma: F.BOLETO },
  // Junho
  { data: '2026-06-05', tipo: D, descricao: 'Salários – junho/2026', valor: '14000.00', categoria: 'Folha de pagamento', forma: F.TRANSFERENCIA },
  { data: '2026-06-09', tipo: R, descricao: 'Venda – Pedido #0975', valor: '24800.00', categoria: 'Vendas', forma: F.PIX },
  { data: '2026-06-10', tipo: D, descricao: 'Aluguel do escritório', valor: '6500.00', categoria: 'Aluguel e condomínio', forma: F.BOLETO },
  { data: '2026-06-15', tipo: D, descricao: 'Simples Nacional – DAS', valor: '3700.00', categoria: 'Impostos', forma: F.BOLETO },
  { data: '2026-06-16', tipo: D, descricao: 'Pagamento fornecedor Distribuidora Norte', valor: '5900.00', categoria: 'Fornecedores', forma: F.BOLETO },
  { data: '2026-06-24', tipo: R, descricao: 'Consultoria – Cliente Delta Tech', valor: '17100.00', categoria: 'Serviços', forma: F.TRANSFERENCIA },
  // Julho
  { data: '2026-07-06', tipo: D, descricao: 'Salários – julho/2026', valor: '14000.00', categoria: 'Folha de pagamento', forma: F.TRANSFERENCIA },
  { data: '2026-07-10', tipo: D, descricao: 'Aluguel do escritório', valor: '6500.00', categoria: 'Aluguel e condomínio', forma: F.BOLETO },
  { data: '2026-07-11', tipo: R, descricao: 'Venda – Pedido #0988', valor: '19200.00', categoria: 'Vendas', forma: F.PIX },
  { data: '2026-07-15', tipo: D, descricao: 'Simples Nacional – DAS', valor: '3300.00', categoria: 'Impostos', forma: F.BOLETO },
  { data: '2026-07-20', tipo: D, descricao: 'Internet e telefonia', valor: '389.90', categoria: 'Utilidades', forma: F.CARTAO_CREDITO },
  { data: '2026-07-26', tipo: R, descricao: 'Venda – Pedido #0994', valor: '17400.00', categoria: 'Vendas', forma: F.CARTAO_CREDITO },
  // Agosto
  { data: '2026-08-05', tipo: D, descricao: 'Salários – agosto/2026', valor: '14200.00', categoria: 'Folha de pagamento', forma: F.TRANSFERENCIA },
  { data: '2026-08-08', tipo: R, descricao: 'Venda – Pedido #1002', valor: '26900.00', categoria: 'Vendas', forma: F.PIX },
  { data: '2026-08-10', tipo: D, descricao: 'Aluguel do escritório', valor: '6500.00', categoria: 'Aluguel e condomínio', forma: F.BOLETO },
  { data: '2026-08-14', tipo: D, descricao: 'Simples Nacional – DAS', valor: '3900.00', categoria: 'Impostos', forma: F.BOLETO },
  { data: '2026-08-19', tipo: D, descricao: 'Anúncios em redes sociais', valor: '1200.00', categoria: 'Marketing', forma: F.CARTAO_CREDITO },
  { data: '2026-08-21', tipo: R, descricao: 'Consultoria – Cliente Beta Ltda.', valor: '18300.00', categoria: 'Serviços', forma: F.TRANSFERENCIA },
  // Setembro
  { data: '2026-09-04', tipo: D, descricao: 'Salários – setembro/2026', valor: '14200.00', categoria: 'Folha de pagamento', forma: F.TRANSFERENCIA },
  { data: '2026-09-10', tipo: R, descricao: 'Venda – Pedido #1012', valor: '28400.00', categoria: 'Vendas', forma: F.PIX },
  { data: '2026-09-10', tipo: D, descricao: 'Aluguel do escritório', valor: '6500.00', categoria: 'Aluguel e condomínio', forma: F.BOLETO },
  { data: '2026-09-18', tipo: D, descricao: 'Pagamento fornecedor Papelaria Central', valor: '2300.00', categoria: 'Fornecedores', forma: F.PIX },
  { data: '2026-09-23', tipo: R, descricao: 'Consultoria – Cliente Alfa Comércio', valor: '18900.00', categoria: 'Serviços', forma: F.TRANSFERENCIA },
  { data: '2026-09-25', tipo: D, descricao: 'Energia elétrica', valor: '612.40', categoria: 'Utilidades', forma: F.BOLETO },
  // Outubro
  { data: '2026-10-02', tipo: R, descricao: 'Venda – Pedido #1020', valor: '7000.00', categoria: 'Vendas', forma: F.PIX },
  { data: '2026-10-05', tipo: D, descricao: 'Salários – outubro/2026', valor: '14200.00', categoria: 'Folha de pagamento', forma: F.TRANSFERENCIA },
  { data: '2026-10-05', tipo: R, descricao: 'Venda – Pedido #1027', valor: '8570.00', categoria: 'Vendas', forma: F.CARTAO_CREDITO },
  { data: '2026-10-08', tipo: R, descricao: 'Consultoria – Cliente Alfa Comércio', valor: '9800.00', categoria: 'Serviços', forma: F.TRANSFERENCIA },
  { data: '2026-10-10', tipo: D, descricao: 'Aluguel do escritório', valor: '6500.00', categoria: 'Aluguel e condomínio', forma: F.BOLETO },
  { data: '2026-10-12', tipo: D, descricao: 'Pagamento fornecedor Distribuidora Norte', valor: '4540.00', categoria: 'Fornecedores', forma: F.BOLETO },
  { data: '2026-10-15', tipo: R, descricao: 'Venda – Pedido #1031', valor: '12400.00', categoria: 'Vendas', forma: F.PIX },
  { data: '2026-10-15', tipo: D, descricao: 'Simples Nacional – DAS', valor: '3900.00', categoria: 'Impostos', forma: F.BOLETO },
  { data: '2026-10-18', tipo: D, descricao: 'Campanha de marketing digital', valor: '1350.00', categoria: 'Marketing', forma: F.CARTAO_CREDITO },
  { data: '2026-10-20', tipo: D, descricao: 'Anúncios em redes sociais', valor: '450.00', categoria: 'Marketing', forma: F.CARTAO_CREDITO },
  { data: '2026-10-22', tipo: R, descricao: 'Venda – Pedido #1038', valor: '1780.00', categoria: 'Vendas', forma: F.PIX },
  { data: '2026-10-25', tipo: R, descricao: 'Consultoria – Cliente Beta Ltda.', valor: '5500.00', categoria: 'Serviços', forma: F.TRANSFERENCIA },
  { data: '2026-10-27', tipo: D, descricao: 'Pagamento fornecedor Papelaria Central', valor: '840.00', categoria: 'Fornecedores', forma: F.PIX },
  { data: '2026-10-28', tipo: R, descricao: 'Venda – Pedido #1043', valor: '3200.00', categoria: 'Vendas', forma: F.PIX },
  // Novembro
  { data: '2026-11-03', tipo: R, descricao: 'Venda – Pedido #1049', valor: '4100.00', categoria: 'Vendas', forma: F.PIX },
  { data: '2026-11-05', tipo: D, descricao: 'Salários – novembro/2026', valor: '14200.00', categoria: 'Folha de pagamento', forma: F.TRANSFERENCIA },
  { data: '2026-11-06', tipo: D, descricao: 'Pagamento fornecedor Papelaria Central', valor: '1120.00', categoria: 'Fornecedores', forma: F.PIX },
];

async function seedTransacoes(idPorChave: Map<string, number>): Promise<number> {
  const autor = await prisma.user.findUniqueOrThrow({ where: { email: requireEnv('SEED_FINANCEIRO_EMAIL').toLowerCase() } });
  const regrasDb = await prisma.categoryRule.findMany({
    where: { ativa: true, categoria: { ativa: true } },
    select: { id: true, palavraChave: true, prioridade: true, categoriaId: true, categoria: { select: { tipo: true } } },
  });

  let criadas = 0;
  for (const t of transacoes) {
    const categoriaId = idPorChave.get(`${t.tipo}:${t.categoria}`);
    if (!categoriaId) throw new Error(`Categoria "${t.categoria}" não encontrada para "${t.descricao}"`);
    const data = new Date(`${t.data}T00:00:00.000Z`);
    const valor = new Prisma.Decimal(t.valor);

    // Inclui as excluídas logicamente, para não recriar o que o usuário apagou
    const existe = await prisma.transaction.findFirst({
      where: { descricao: t.descricao, data, valor, criadoPorId: autor.id },
      select: { id: true },
    });
    if (existe) continue;

    // Como na API: regraId só quando a regra sugere exatamente esta categoria
    const regra = escolherRegra(
      t.descricao,
      regrasDb.filter((r) => r.categoria.tipo === t.tipo),
    );
    await prisma.transaction.create({
      data: {
        tipo: t.tipo,
        valor,
        data,
        descricao: t.descricao,
        categoriaId,
        regraId: regra && regra.categoriaId === categoriaId ? regra.id : null,
        formaPagamento: t.forma,
        criadoPorId: autor.id,
      },
    });
    criadas += 1;
  }
  return criadas;
}

const PAGAR = TipoConta.PAGAR;
const RECEBER = TipoConta.RECEBER;

const contasAbertas: Array<{
  tipo: TipoConta;
  contraparte: string;
  descricao: string;
  valor: string;
  /** dias a partir de hoje (negativo = vencida) */
  offset: number;
  categoria: string;
  periodicidade?: Periodicidade;
}> = [
  { tipo: PAGAR, contraparte: 'Telecom Brasil', descricao: 'Internet e telefonia', valor: '389.90', offset: -28, categoria: 'Utilidades', periodicidade: Periodicidade.MENSAL },
  { tipo: PAGAR, contraparte: 'Contabilidade Silva', descricao: 'Honorários mensais', valor: '1150.00', offset: -20, categoria: 'Serviços contratados', periodicidade: Periodicidade.MENSAL },
  { tipo: PAGAR, contraparte: 'Imobiliária Porto', descricao: 'Aluguel do escritório', valor: '6500.00', offset: 3, categoria: 'Aluguel e condomínio', periodicidade: Periodicidade.MENSAL },
  { tipo: PAGAR, contraparte: 'Papelaria Central', descricao: 'Material de escritório', valor: '600.10', offset: 12, categoria: 'Fornecedores' },
  { tipo: RECEBER, contraparte: 'Beta Ltda.', descricao: 'Consultoria – parcela 2/3', valor: '2500.00', offset: 2, categoria: 'Serviços' },
  { tipo: RECEBER, contraparte: 'Alfa Comércio', descricao: 'Venda – Pedido #1052', valor: '1850.00', offset: 5, categoria: 'Vendas' },
  { tipo: RECEBER, contraparte: 'Gama Serviços', descricao: 'Consultoria mensal', valor: '3200.00', offset: 11, categoria: 'Serviços', periodicidade: Periodicidade.MENSAL },
  { tipo: RECEBER, contraparte: 'Delta Tech', descricao: 'Venda – Pedido #1055', valor: '1480.00', offset: 16, categoria: 'Vendas' },
  { tipo: RECEBER, contraparte: 'Loja Horizonte', descricao: 'Venda – Pedido #1058', valor: '970.00', offset: 20, categoria: 'Vendas' },
  { tipo: RECEBER, contraparte: 'Mercado Bom Preço', descricao: 'Venda – Pedido #1060', valor: '1300.00', offset: 24, categoria: 'Vendas' },
  { tipo: RECEBER, contraparte: 'Studio Criativo', descricao: 'Consultoria – projeto do site', valor: '1000.00', offset: 28, categoria: 'Serviços' },
];

/** Contas já baixadas: apontam para transações fixas do seed. */
const contasPagas: Array<{
  tipo: TipoConta;
  contraparte: string;
  descricao: string;
  categoria: string;
  transacao: { descricao: string; data: string; valor: string };
}> = [
  { tipo: PAGAR, contraparte: 'Receita Federal', descricao: 'Simples Nacional – DAS', categoria: 'Impostos', transacao: { descricao: 'Simples Nacional – DAS', data: '2026-10-15', valor: '3900.00' } },
  { tipo: PAGAR, contraparte: 'Distribuidora Norte', descricao: 'Compra de mercadorias', categoria: 'Fornecedores', transacao: { descricao: 'Pagamento fornecedor Distribuidora Norte', data: '2026-10-12', valor: '4540.00' } },
  { tipo: RECEBER, contraparte: 'Beta Ltda.', descricao: 'Consultoria – parcela 1/3', categoria: 'Serviços', transacao: { descricao: 'Consultoria – Cliente Beta Ltda.', data: '2026-10-25', valor: '5500.00' } },
  { tipo: RECEBER, contraparte: 'Loja Horizonte', descricao: 'Venda – Pedido #1049', categoria: 'Vendas', transacao: { descricao: 'Venda – Pedido #1049', data: '2026-11-03', valor: '4100.00' } },
];

function tipoDaConta(tipo: TipoConta): TipoMovimentacao {
  return tipo === TipoConta.PAGAR ? TipoMovimentacao.DESPESA : TipoMovimentacao.RECEITA;
}

async function seedContas(idPorChave: Map<string, number>): Promise<number> {
  const autor = await prisma.user.findUniqueOrThrow({ where: { email: requireEnv('SEED_FINANCEIRO_EMAIL').toLowerCase() } });
  const hoje = hojeData();
  let criadas = 0;

  const categoriaDe = (tipo: TipoConta, nome: string): number => {
    const id = idPorChave.get(`${tipoDaConta(tipo)}:${nome}`);
    if (!id) throw new Error(`Categoria "${nome}" não encontrada para a conta`);
    return id;
  };
  const jaExiste = (tipo: TipoConta, descricao: string, contraparte: string) =>
    prisma.account.findFirst({ where: { tipo, descricao, contraparte, criadoPorId: autor.id }, select: { id: true } });

  for (const c of contasAbertas) {
    if (await jaExiste(c.tipo, c.descricao, c.contraparte)) continue;
    const vencimento = somarDias(hoje, c.offset);
    await prisma.account.create({
      data: {
        tipo: c.tipo,
        descricao: c.descricao,
        contraparte: c.contraparte,
        valor: new Prisma.Decimal(c.valor),
        vencimento,
        categoriaId: categoriaDe(c.tipo, c.categoria),
        recorrente: Boolean(c.periodicidade),
        periodicidade: c.periodicidade ?? null,
        diaRecorrencia: c.periodicidade ? vencimento.getUTCDate() : null,
        criadoPorId: autor.id,
      },
    });
    criadas += 1;
  }

  for (const c of contasPagas) {
    if (await jaExiste(c.tipo, c.descricao, c.contraparte)) continue;
    const data = new Date(`${c.transacao.data}T00:00:00.000Z`);
    const transacao = await prisma.transaction.findFirst({
      where: {
        descricao: c.transacao.descricao,
        data,
        valor: new Prisma.Decimal(c.transacao.valor),
        criadoPorId: autor.id,
        excluidoEm: null,
        contaOrigem: { is: null },
      },
      select: { id: true },
    });
    if (!transacao) continue; // transação apagada/já vinculada: não inventa outra
    await prisma.account.create({
      data: {
        tipo: c.tipo,
        descricao: c.descricao,
        contraparte: c.contraparte,
        valor: new Prisma.Decimal(c.transacao.valor),
        vencimento: data,
        status: StatusConta.PAGO,
        pagoEm: data,
        transacaoId: transacao.id,
        categoriaId: categoriaDe(c.tipo, c.categoria),
        criadoPorId: autor.id,
      },
    });
    criadas += 1;
  }
  return criadas;
}

const metas: Array<{
  titulo: string;
  tipo: TipoMeta;
  valorAlvo: string;
  de: string;
  ate: string;
  categoria?: string;
  descricao?: string;
}> = [
  { titulo: 'Faturamento mensal', tipo: TipoMeta.FATURAMENTO, valorAlvo: '55000.00', de: '2026-10-01', ate: '2026-10-31' },
  { titulo: 'Teto de despesas operacionais', tipo: TipoMeta.TETO_DESPESAS, valorAlvo: '30000.00', de: '2026-10-01', ate: '2026-10-31' },
  { titulo: 'Margem de lucro', tipo: TipoMeta.MARGEM_LUCRO, valorAlvo: '35.00', de: '2026-10-01', ate: '2026-12-31' },
  {
    titulo: 'Reduzir inadimplência',
    tipo: TipoMeta.INADIMPLENCIA,
    valorAlvo: '5.00',
    de: '2026-10-01',
    ate: '2026-12-31',
    descricao: 'Cobrar os títulos vencidos em até 5 dias.',
  },
  {
    titulo: 'Teto de marketing',
    tipo: TipoMeta.TETO_DESPESAS,
    valorAlvo: '2000.00',
    de: '2026-11-01',
    ate: '2026-11-30',
    categoria: 'Marketing',
  },
  { titulo: 'Margem de lucro de outubro', tipo: TipoMeta.MARGEM_LUCRO, valorAlvo: '30.00', de: '2026-10-01', ate: '2026-10-31' },
];

const UNIDADE_SENTIDO: Partial<Record<TipoMeta, { unidade: UnidadeMeta; sentido: SentidoMeta }>> = {
  FATURAMENTO: { unidade: UnidadeMeta.MOEDA, sentido: SentidoMeta.MAIOR_MELHOR },
  TETO_DESPESAS: { unidade: UnidadeMeta.MOEDA, sentido: SentidoMeta.MENOR_MELHOR },
  MARGEM_LUCRO: { unidade: UnidadeMeta.PERCENTUAL, sentido: SentidoMeta.MAIOR_MELHOR },
  INADIMPLENCIA: { unidade: UnidadeMeta.PERCENTUAL, sentido: SentidoMeta.MENOR_MELHOR },
};

async function seedMetas(idPorChave: Map<string, number>): Promise<number> {
  const autora = await prisma.user.findUniqueOrThrow({ where: { email: requireEnv('SEED_GESTOR_EMAIL').toLowerCase() } });
  let criadas = 0;
  for (const m of metas) {
    const periodoInicio = new Date(`${m.de}T00:00:00.000Z`);
    const existe = await prisma.goal.findFirst({ where: { titulo: m.titulo, periodoInicio, criadoPorId: autora.id }, select: { id: true } });
    if (existe) continue;
    const regra = UNIDADE_SENTIDO[m.tipo];
    if (!regra) throw new Error(`Tipo de meta sem unidade/sentido no seed: ${m.tipo}`);
    let categoriaId: number | null = null;
    if (m.categoria) {
      const tipoCat = m.tipo === TipoMeta.FATURAMENTO ? TipoMovimentacao.RECEITA : TipoMovimentacao.DESPESA;
      categoriaId = idPorChave.get(`${tipoCat}:${m.categoria}`) ?? null;
      if (!categoriaId) throw new Error(`Categoria "${m.categoria}" não encontrada para a meta "${m.titulo}"`);
    }
    await prisma.goal.create({
      data: {
        titulo: m.titulo,
        tipo: m.tipo,
        unidade: regra.unidade,
        sentido: regra.sentido,
        valorAlvo: new Prisma.Decimal(m.valorAlvo),
        periodoInicio,
        periodoFim: new Date(`${m.ate}T00:00:00.000Z`),
        categoriaId,
        descricao: m.descricao ?? null,
        criadoPorId: autora.id,
      },
    });
    criadas += 1;
  }
  return criadas;
}

function verificarAmbiente(): void {
  if (process.env.NODE_ENV === 'production' && process.env.SEED_ALLOW_PRODUCTION !== 'true') {
    throw new Error(
      'Seed recusado: NODE_ENV=production. Ele cria usuários com senhas de teste e é só para desenvolvimento. ' +
        'Se for mesmo intencional, defina SEED_ALLOW_PRODUCTION=true.',
    );
  }
}

// Só cria os usuários que faltam; SEED_RESET_USERS=true restaura os existentes
async function seedUsuarios(): Promise<{ criados: number; resetados: number }> {
  const reset = process.env.SEED_RESET_USERS === 'true';
  let criados = 0;
  let resetados = 0;
  for (const u of usuarios) {
    const email = requireEnv(u.emailVar).toLowerCase();
    const existente = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (existente && !reset) continue;

    const senhaHash = await bcrypt.hash(requireEnv(u.senhaVar), BCRYPT_ROUNDS);
    if (existente) {
      await prisma.user.update({
        where: { id: existente.id },
        data: {
          nome: u.nome,
          perfil: u.perfil,
          senhaHash,
          ativo: true,
          tentativasFalhas: 0,
          bloqueadoAte: null,
          trocarSenha: false,
          // Derruba sessões abertas com a senha anterior
          sessaoVersao: { increment: 1 },
        },
      });
      resetados += 1;
    } else {
      await prisma.user.create({ data: { nome: u.nome, email, perfil: u.perfil, senhaHash } });
      criados += 1;
    }
  }
  return { criados, resetados };
}

async function main(): Promise<void> {
  verificarAmbiente();

  // Usuários
  const { criados: usuariosCriados, resetados } = await seedUsuarios();
  console.log(
    `✔ ${usuarios.length} usuários de teste (${usuariosCriados} novos${resetados ? `, ${resetados} redefinidos por SEED_RESET_USERS` : ''})`,
  );

  // Categorias
  const idPorChave = new Map<string, number>();
  for (const c of categorias) {
    const cat = await prisma.category.upsert({
      where: { nome_tipo: { nome: c.nome, tipo: c.tipo } },
      update: { ativa: true },
      create: c,
    });
    idPorChave.set(`${c.tipo}:${c.nome}`, cat.id);
  }
  console.log(`✔ ${categorias.length} categorias`);

  // Regras de categorização automática
  for (const r of regras) {
    const categoriaId = idPorChave.get(`${r.tipo}:${r.categoria}`);
    if (!categoriaId) throw new Error(`Categoria "${r.categoria}" não encontrada para a regra "${r.palavraChave}"`);
    const palavraChave = normalizar(r.palavraChave);
    await prisma.categoryRule.upsert({
      where: { palavraChave },
      update: { categoriaId, prioridade: r.prioridade ?? 0, ativa: true },
      create: { palavraChave, categoriaId, prioridade: r.prioridade ?? 0 },
    });
  }
  console.log(`✔ ${regras.length} regras de categorização`);

  // Transações de exemplo
  const criadas = await seedTransacoes(idPorChave);
  console.log(`✔ ${transacoes.length} transações de exemplo (${criadas} novas)`);

  // Contas a pagar e a receber
  const contasCriadas = await seedContas(idPorChave);
  console.log(`✔ ${contasAbertas.length + contasPagas.length} contas a pagar/receber (${contasCriadas} novas)`);

  // Metas financeiras
  const metasCriadas = await seedMetas(idPorChave);
  console.log(`✔ ${metas.length} metas financeiras (${metasCriadas} novas)`);
}

main()
  .catch((err: unknown) => {
    console.error('✖ Falha no seed:', err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
