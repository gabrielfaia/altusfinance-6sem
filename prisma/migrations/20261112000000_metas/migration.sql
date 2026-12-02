-- AlterEnum
ALTER TYPE "TipoMeta" ADD VALUE 'LUCRO';
ALTER TYPE "TipoMeta" ADD VALUE 'CRESCIMENTO_RECEITA';

-- AlterTable
ALTER TABLE "metas" ADD COLUMN     "categoriaId" INTEGER;

-- CreateIndex
CREATE INDEX "metas_categoriaId_idx" ON "metas"("categoriaId");

-- AddForeignKey
ALTER TABLE "metas" ADD CONSTRAINT "metas_categoriaId_fkey" FOREIGN KEY ("categoriaId") REFERENCES "categorias"("id") ON DELETE SET NULL ON UPDATE CASCADE;
