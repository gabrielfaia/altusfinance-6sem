-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AcaoAuditoria" ADD VALUE 'MFA_ATIVADO';
ALTER TYPE "AcaoAuditoria" ADD VALUE 'MFA_RECUPERACAO_USADA';

-- AlterTable
ALTER TABLE "usuarios" ADD COLUMN     "mfaAtivo" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "mfaSecret" VARCHAR(255),
ADD COLUMN     "mfaUltimoPasso" INTEGER;

-- CreateTable
CREATE TABLE "codigos_recuperacao_mfa" (
    "id" SERIAL NOT NULL,
    "usuarioId" INTEGER NOT NULL,
    "codigoHash" VARCHAR(64) NOT NULL,
    "usadoEm" TIMESTAMP(3),
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "codigos_recuperacao_mfa_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "codigos_recuperacao_mfa_usuarioId_codigoHash_key" ON "codigos_recuperacao_mfa"("usuarioId", "codigoHash");

-- AddForeignKey
ALTER TABLE "codigos_recuperacao_mfa" ADD CONSTRAINT "codigos_recuperacao_mfa_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "usuarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;
