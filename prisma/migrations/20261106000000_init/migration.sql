-- CreateEnum
CREATE TYPE "Perfil" AS ENUM ('ADMIN', 'GESTOR', 'FINANCEIRO');

-- CreateEnum
CREATE TYPE "TipoMovimentacao" AS ENUM ('RECEITA', 'DESPESA');

-- CreateEnum
CREATE TYPE "FormaPagamento" AS ENUM ('PIX', 'DINHEIRO', 'CARTAO_CREDITO', 'CARTAO_DEBITO', 'BOLETO', 'TRANSFERENCIA', 'OUTRO');

-- CreateEnum
CREATE TYPE "TipoConta" AS ENUM ('PAGAR', 'RECEBER');

-- CreateEnum
CREATE TYPE "StatusConta" AS ENUM ('PENDENTE', 'PAGO', 'VENCIDO');

-- CreateEnum
CREATE TYPE "Periodicidade" AS ENUM ('SEMANAL', 'MENSAL', 'TRIMESTRAL', 'ANUAL');

-- CreateEnum
CREATE TYPE "TipoRelatorio" AS ENUM ('RECEITAS', 'DESPESAS', 'FLUXO_CAIXA', 'DRE', 'COMPARATIVO_MENSAL', 'INADIMPLENCIA');

-- CreateEnum
CREATE TYPE "FormatoRelatorio" AS ENUM ('PDF', 'XLSX');

-- CreateEnum
CREATE TYPE "StatusRelatorio" AS ENUM ('AGUARDANDO_APROVACAO', 'APROVADO', 'REJEITADO');

-- CreateEnum
CREATE TYPE "TipoMeta" AS ENUM ('FATURAMENTO', 'TETO_DESPESAS', 'MARGEM_LUCRO', 'INADIMPLENCIA', 'OUTRO');

-- CreateEnum
CREATE TYPE "UnidadeMeta" AS ENUM ('MOEDA', 'PERCENTUAL');

-- CreateEnum
CREATE TYPE "SentidoMeta" AS ENUM ('MAIOR_MELHOR', 'MENOR_MELHOR');

-- CreateEnum
CREATE TYPE "AcaoAuditoria" AS ENUM ('CRIACAO', 'EDICAO', 'EXCLUSAO', 'EXPORTACAO', 'LOGIN', 'LOGIN_FALHA', 'LOGIN_BLOQUEADO', 'LOGOUT', 'ALTERACAO_PERFIL', 'DESATIVACAO', 'REATIVACAO', 'APROVACAO', 'REJEICAO', 'BAIXA');

-- CreateTable
CREATE TABLE "usuarios" (
    "id" SERIAL NOT NULL,
    "nome" VARCHAR(120) NOT NULL,
    "email" VARCHAR(160) NOT NULL,
    "senhaHash" VARCHAR(255) NOT NULL,
    "perfil" "Perfil" NOT NULL DEFAULT 'FINANCEIRO',
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "tentativasFalhas" INTEGER NOT NULL DEFAULT 0,
    "bloqueadoAte" TIMESTAMP(3),
    "ultimoAcesso" TIMESTAMP(3),
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "usuarios_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "categorias" (
    "id" SERIAL NOT NULL,
    "nome" VARCHAR(80) NOT NULL,
    "tipo" "TipoMovimentacao" NOT NULL,
    "ativa" BOOLEAN NOT NULL DEFAULT true,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "categorias_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "regras_categoria" (
    "id" SERIAL NOT NULL,
    "palavraChave" VARCHAR(80) NOT NULL,
    "categoriaId" INTEGER NOT NULL,
    "prioridade" INTEGER NOT NULL DEFAULT 0,
    "ativa" BOOLEAN NOT NULL DEFAULT true,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "regras_categoria_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transacoes" (
    "id" SERIAL NOT NULL,
    "tipo" "TipoMovimentacao" NOT NULL,
    "valor" DECIMAL(14,2) NOT NULL,
    "data" DATE NOT NULL,
    "descricao" VARCHAR(255) NOT NULL,
    "categoriaId" INTEGER NOT NULL,
    "formaPagamento" "FormaPagamento",
    "observacoes" TEXT,
    "regraId" INTEGER,
    "criadoPorId" INTEGER NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,
    "excluidoEm" TIMESTAMP(3),

    CONSTRAINT "transacoes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contas" (
    "id" SERIAL NOT NULL,
    "tipo" "TipoConta" NOT NULL,
    "descricao" VARCHAR(255) NOT NULL,
    "contraparte" VARCHAR(150) NOT NULL,
    "valor" DECIMAL(14,2) NOT NULL,
    "vencimento" DATE NOT NULL,
    "status" "StatusConta" NOT NULL DEFAULT 'PENDENTE',
    "categoriaId" INTEGER,
    "recorrente" BOOLEAN NOT NULL DEFAULT false,
    "periodicidade" "Periodicidade",
    "observacoes" TEXT,
    "pagoEm" TIMESTAMP(3),
    "transacaoId" INTEGER,
    "criadoPorId" INTEGER NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,
    "excluidoEm" TIMESTAMP(3),

    CONSTRAINT "contas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "metas" (
    "id" SERIAL NOT NULL,
    "titulo" VARCHAR(120) NOT NULL,
    "tipo" "TipoMeta" NOT NULL,
    "unidade" "UnidadeMeta" NOT NULL DEFAULT 'MOEDA',
    "sentido" "SentidoMeta" NOT NULL DEFAULT 'MAIOR_MELHOR',
    "valorAlvo" DECIMAL(14,2) NOT NULL,
    "periodoInicio" DATE NOT NULL,
    "periodoFim" DATE NOT NULL,
    "descricao" TEXT,
    "ativa" BOOLEAN NOT NULL DEFAULT true,
    "criadoPorId" INTEGER NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "metas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "relatorios" (
    "id" SERIAL NOT NULL,
    "titulo" VARCHAR(160) NOT NULL,
    "tipo" "TipoRelatorio" NOT NULL,
    "formato" "FormatoRelatorio" NOT NULL,
    "periodoInicio" DATE NOT NULL,
    "periodoFim" DATE NOT NULL,
    "filtros" JSONB,
    "arquivoPath" VARCHAR(500),
    "status" "StatusRelatorio" NOT NULL DEFAULT 'AGUARDANDO_APROVACAO',
    "motivoRejeicao" TEXT,
    "geradoPorId" INTEGER NOT NULL,
    "decididoPorId" INTEGER,
    "decididoEm" TIMESTAMP(3),
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "relatorios_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "logs_auditoria" (
    "id" SERIAL NOT NULL,
    "usuarioId" INTEGER,
    "usuarioEmail" VARCHAR(160),
    "acao" "AcaoAuditoria" NOT NULL,
    "entidade" VARCHAR(60) NOT NULL,
    "entidadeId" VARCHAR(60),
    "descricao" VARCHAR(255),
    "dadosAntes" JSONB,
    "dadosDepois" JSONB,
    "ip" VARCHAR(45),
    "userAgent" VARCHAR(255),
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "logs_auditoria_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "usuarios_email_key" ON "usuarios"("email");

-- CreateIndex
CREATE UNIQUE INDEX "categorias_nome_tipo_key" ON "categorias"("nome", "tipo");

-- CreateIndex
CREATE UNIQUE INDEX "regras_categoria_palavraChave_key" ON "regras_categoria"("palavraChave");

-- CreateIndex
CREATE INDEX "regras_categoria_categoriaId_idx" ON "regras_categoria"("categoriaId");

-- CreateIndex
CREATE INDEX "transacoes_data_idx" ON "transacoes"("data");

-- CreateIndex
CREATE INDEX "transacoes_tipo_data_idx" ON "transacoes"("tipo", "data");

-- CreateIndex
CREATE INDEX "transacoes_categoriaId_idx" ON "transacoes"("categoriaId");

-- CreateIndex
CREATE INDEX "transacoes_excluidoEm_idx" ON "transacoes"("excluidoEm");

-- CreateIndex
CREATE UNIQUE INDEX "contas_transacaoId_key" ON "contas"("transacaoId");

-- CreateIndex
CREATE INDEX "contas_tipo_status_vencimento_idx" ON "contas"("tipo", "status", "vencimento");

-- CreateIndex
CREATE INDEX "contas_vencimento_idx" ON "contas"("vencimento");

-- CreateIndex
CREATE INDEX "contas_excluidoEm_idx" ON "contas"("excluidoEm");

-- CreateIndex
CREATE INDEX "metas_periodoInicio_periodoFim_idx" ON "metas"("periodoInicio", "periodoFim");

-- CreateIndex
CREATE INDEX "relatorios_status_idx" ON "relatorios"("status");

-- CreateIndex
CREATE INDEX "relatorios_criadoEm_idx" ON "relatorios"("criadoEm");

-- CreateIndex
CREATE INDEX "logs_auditoria_criadoEm_idx" ON "logs_auditoria"("criadoEm");

-- CreateIndex
CREATE INDEX "logs_auditoria_usuarioId_idx" ON "logs_auditoria"("usuarioId");

-- CreateIndex
CREATE INDEX "logs_auditoria_acao_idx" ON "logs_auditoria"("acao");

-- CreateIndex
CREATE INDEX "logs_auditoria_entidade_entidadeId_idx" ON "logs_auditoria"("entidade", "entidadeId");

-- AddForeignKey
ALTER TABLE "regras_categoria" ADD CONSTRAINT "regras_categoria_categoriaId_fkey" FOREIGN KEY ("categoriaId") REFERENCES "categorias"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transacoes" ADD CONSTRAINT "transacoes_categoriaId_fkey" FOREIGN KEY ("categoriaId") REFERENCES "categorias"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transacoes" ADD CONSTRAINT "transacoes_regraId_fkey" FOREIGN KEY ("regraId") REFERENCES "regras_categoria"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transacoes" ADD CONSTRAINT "transacoes_criadoPorId_fkey" FOREIGN KEY ("criadoPorId") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contas" ADD CONSTRAINT "contas_categoriaId_fkey" FOREIGN KEY ("categoriaId") REFERENCES "categorias"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contas" ADD CONSTRAINT "contas_transacaoId_fkey" FOREIGN KEY ("transacaoId") REFERENCES "transacoes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contas" ADD CONSTRAINT "contas_criadoPorId_fkey" FOREIGN KEY ("criadoPorId") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "metas" ADD CONSTRAINT "metas_criadoPorId_fkey" FOREIGN KEY ("criadoPorId") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "relatorios" ADD CONSTRAINT "relatorios_geradoPorId_fkey" FOREIGN KEY ("geradoPorId") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "relatorios" ADD CONSTRAINT "relatorios_decididoPorId_fkey" FOREIGN KEY ("decididoPorId") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "logs_auditoria" ADD CONSTRAINT "logs_auditoria_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;
