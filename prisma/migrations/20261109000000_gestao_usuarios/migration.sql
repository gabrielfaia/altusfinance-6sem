-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AcaoAuditoria" ADD VALUE 'SENHA_REDEFINIDA';
ALTER TYPE "AcaoAuditoria" ADD VALUE 'SENHA_ALTERADA';
ALTER TYPE "AcaoAuditoria" ADD VALUE 'DESBLOQUEIO';
ALTER TYPE "AcaoAuditoria" ADD VALUE 'MFA_RESETADO';

-- AlterTable
ALTER TABLE "usuarios" ADD COLUMN     "sessaoVersao" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "trocarSenha" BOOLEAN NOT NULL DEFAULT false;
