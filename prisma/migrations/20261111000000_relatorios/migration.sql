-- AlterEnum
ALTER TYPE "TipoRelatorio" ADD VALUE 'CONTAS_PAGAR';
ALTER TYPE "TipoRelatorio" ADD VALUE 'CONTAS_RECEBER';
ALTER TYPE "TipoRelatorio" ADD VALUE 'CATEGORIAS';
ALTER TYPE "TipoRelatorio" ADD VALUE 'PROJECAO';

-- AlterTable
ALTER TABLE "relatorios" ADD COLUMN     "dados" JSONB;

-- CreateIndex
CREATE INDEX "relatorios_geradoPorId_idx" ON "relatorios"("geradoPorId");
