-- AlterEnum
ALTER TYPE "AcaoAuditoria" ADD VALUE 'ESTORNO';

-- AlterTable
ALTER TABLE "contas" ADD COLUMN     "diaRecorrencia" INTEGER,
ADD COLUMN     "recorrenciaOrigemId" INTEGER,
ALTER COLUMN "pagoEm" SET DATA TYPE DATE;

-- CreateIndex
CREATE UNIQUE INDEX "contas_recorrenciaOrigemId_key" ON "contas"("recorrenciaOrigemId");

-- AddForeignKey
ALTER TABLE "contas" ADD CONSTRAINT "contas_recorrenciaOrigemId_fkey" FOREIGN KEY ("recorrenciaOrigemId") REFERENCES "contas"("id") ON DELETE SET NULL ON UPDATE CASCADE;
