-- Etapa 9 — LGPD (anonimização de usuário) e busca sem acentos.
-- Escrita à mão, no padrão das anteriores.

-- AlterEnum
ALTER TYPE "AcaoAuditoria" ADD VALUE 'ANONIMIZACAO';

-- AlterTable
ALTER TABLE "usuarios" ADD COLUMN     "anonimizadoEm" TIMESTAMP(3),
ADD COLUMN     "buscaNormalizada" TEXT;

-- AlterTable
ALTER TABLE "transacoes" ADD COLUMN     "buscaNormalizada" TEXT;

-- AlterTable
ALTER TABLE "contas" ADD COLUMN     "buscaNormalizada" TEXT;

-- AlterTable
ALTER TABLE "logs_auditoria" ADD COLUMN     "buscaNormalizada" TEXT;

-- ---------------------------------------------------------------------------
-- Busca sem acentos: "eletrica" encontra "Energia elétrica".
-- Sem a extensão unaccent (não há garantia de que exista no PostgreSQL embutido do
-- `npm run db:local`): translate() com os acentos do português + lower() — ambas nativas
-- e IMMUTABLE. lower() no locale C só converte ASCII, por isso o translate vem antes
-- (troca também as maiúsculas acentuadas). A aplicação normaliza o termo do mesmo jeito
-- (src/lib/busca.ts) e consulta com LIKE parametrizado pelo Prisma.
-- As colunas "buscaNormalizada" são mantidas pelos gatilhos abaixo; a aplicação nunca as grava.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION "altus_normalizar_busca"(texto TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT lower(translate(coalesce(texto, ''),
    'ÁÀÂÃÄÅáàâãäåÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇçÑñÝýÿ',
    'AAAAAAaaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCcNnYyy'))
$$;

CREATE OR REPLACE FUNCTION "altus_busca_transacoes"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW."buscaNormalizada" := "altus_normalizar_busca"(NEW."descricao");
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION "altus_busca_contas"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW."buscaNormalizada" := "altus_normalizar_busca"(NEW."descricao" || E'\n' || NEW."contraparte");
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION "altus_busca_usuarios"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW."buscaNormalizada" := "altus_normalizar_busca"(NEW."nome" || E'\n' || NEW."email");
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION "altus_busca_logs_auditoria"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW."buscaNormalizada" := "altus_normalizar_busca"(coalesce(NEW."descricao", '') || E'\n' || coalesce(NEW."usuarioEmail", ''));
  RETURN NEW;
END
$$;

CREATE TRIGGER "transacoes_busca_normalizada" BEFORE INSERT OR UPDATE ON "transacoes"
  FOR EACH ROW EXECUTE FUNCTION "altus_busca_transacoes"();

CREATE TRIGGER "contas_busca_normalizada" BEFORE INSERT OR UPDATE ON "contas"
  FOR EACH ROW EXECUTE FUNCTION "altus_busca_contas"();

CREATE TRIGGER "usuarios_busca_normalizada" BEFORE INSERT OR UPDATE ON "usuarios"
  FOR EACH ROW EXECUTE FUNCTION "altus_busca_usuarios"();

CREATE TRIGGER "logs_auditoria_busca_normalizada" BEFORE INSERT OR UPDATE ON "logs_auditoria"
  FOR EACH ROW EXECUTE FUNCTION "altus_busca_logs_auditoria"();

-- Preenche as linhas existentes (os gatilhos calculam o valor).
UPDATE "transacoes" SET "buscaNormalizada" = NULL;
UPDATE "contas" SET "buscaNormalizada" = NULL;
UPDATE "usuarios" SET "buscaNormalizada" = NULL;
UPDATE "logs_auditoria" SET "buscaNormalizada" = NULL;
