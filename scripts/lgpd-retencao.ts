// Remove IP e User-Agent dos logs de auditoria antigos. Uso: npm run lgpd:retencao [-- --dry-run] [--dias=N]
import { AcaoAuditoria, Prisma, PrismaClient } from '@prisma/client';
import path from 'node:path';

try {
  process.loadEnvFile(path.resolve(__dirname, '..', '.env'));
} catch {
  // sem .env: variáveis podem vir do ambiente
}

// 6 meses: guarda mínima de registros de acesso do Marco Civil da Internet (art. 15)
const PADRAO_DIAS = 180;

function lerDias(): number {
  const arg = process.argv.slice(2).find((a) => a.startsWith('--dias='))?.slice('--dias='.length);
  const bruto = arg ?? process.env.LGPD_RETENCAO_DIAS ?? String(PADRAO_DIAS);
  const dias = Number(bruto);
  if (!Number.isInteger(dias) || dias < 30 || dias > 3650) {
    throw new Error(`Prazo de retenção inválido: ${bruto}. Use um número inteiro de dias entre 30 e 3650.`);
  }
  return dias;
}

async function main(): Promise<void> {
  const dryRun = process.argv.slice(2).includes('--dry-run');
  const dias = lerDias();
  const limite = new Date(Date.now() - dias * 24 * 60 * 60 * 1000);
  const where: Prisma.AuditLogWhereInput = {
    criadoEm: { lt: limite },
    OR: [{ ip: { not: null } }, { userAgent: { not: null } }],
  };

  const prisma = new PrismaClient();
  try {
    const total = await prisma.auditLog.count({ where });
    console.log(
      `Retenção: ${dias} dias · registros de auditoria anteriores a ${limite.toISOString()} com IP/navegador: ${total}.`,
    );
    if (dryRun) {
      console.log('--dry-run: nada foi alterado.');
      return;
    }
    if (total === 0) {
      console.log('Nada a fazer.');
      return;
    }

    const alterados = await prisma.$transaction(async (tx) => {
      const { count } = await tx.auditLog.updateMany({ where, data: { ip: null, userAgent: null } });
      await tx.auditLog.create({
        data: {
          acao: AcaoAuditoria.ANONIMIZACAO,
          entidade: 'AuditLog',
          descricao: `Retenção LGPD: IP e navegador removidos de ${count} registros anteriores a ${limite.toISOString().slice(0, 10)} (prazo de ${dias} dias)`,
          dadosDepois: { registros: count, prazoDias: dias, anterioresA: limite.toISOString() },
        },
      });
      return count;
    }, { timeout: 120_000 });
    console.log(`IP e navegador removidos de ${alterados} registros.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error('Falha na retenção:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
