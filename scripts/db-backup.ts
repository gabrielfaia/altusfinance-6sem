// Uso: npm run db:backup [-- --formato=json|pg_dump] [--manter=N]
import path from 'node:path';
import { statSync } from 'node:fs';
import {
  EXT_DUMP,
  EXT_JSON,
  argumento,
  backupJson,
  backupPgDump,
  carregarAmbiente,
  encontrarBinario,
  formatarBytes,
  garantirPasta,
  lerConexao,
  nomeBase,
  novoPrisma,
  PASTA_BACKUPS,
  rotacionar,
  versaoMaiorDoServidor,
  type Formato,
} from './backup-comum';

carregarAmbiente();

function lerManter(): number {
  const bruto = argumento('manter') ?? process.env.BACKUP_MANTER ?? '7';
  const n = Number(bruto);
  if (!Number.isInteger(n) || n < 1 || n > 365) throw new Error(`--manter / BACKUP_MANTER inválido: ${bruto} (use 1 a 365).`);
  return n;
}

export async function executarBackup(opcoes: { formato?: Formato; manter: number; protegido?: string }): Promise<string> {
  const conexao = lerConexao();
  const prisma = novoPrisma(conexao);
  try {
    let formato: Formato = opcoes.formato ?? 'json';
    const pgDump = opcoes.formato === 'json' ? null : encontrarBinario('pg_dump');
    if (opcoes.formato === undefined && pgDump) {
      const servidor = await versaoMaiorDoServidor(prisma);
      if (pgDump.versaoMaior >= servidor) formato = 'pg_dump';
      else console.log(`pg_dump ${pgDump.versaoMaior} é mais antigo que o servidor (${servidor}): usando o formato JSON.`);
    } else if (opcoes.formato === 'pg_dump' && !pgDump) {
      throw new Error('pg_dump não encontrado (PG_BIN, embedded-postgres, C:\\Program Files\\PostgreSQL ou PATH). Use --formato=json.');
    }

    garantirPasta();
    const destino = path.join(PASTA_BACKUPS, `${nomeBase()}${formato === 'pg_dump' ? EXT_DUMP : EXT_JSON}`);
    console.log(`Gerando backup (${formato}) do banco "${conexao.database}" em ${conexao.host}:${conexao.port}…`);

    if (formato === 'pg_dump' && pgDump) {
      console.log(`Usando ${pgDump.caminho}`);
      await backupPgDump(conexao, pgDump, destino);
    } else {
      const linhas = await backupJson(prisma, conexao, destino);
      const resumo = Object.entries(linhas)
        .map(([t, n]) => `${t}: ${n}`)
        .join(' · ');
      console.log(`Linhas: ${resumo}`);
    }

    console.log(`Backup salvo: ${destino} (${formatarBytes(statSync(destino).size)})`);
    const apagados = rotacionar(opcoes.manter, opcoes.protegido);
    if (apagados.length) console.log(`Rotação (mantém ${opcoes.manter}): apagados ${apagados.join(', ')}`);
    return destino;
  } finally {
    await prisma.$disconnect();
  }
}

async function main(): Promise<void> {
  const bruto = argumento('formato');
  if (bruto !== undefined && bruto !== 'json' && bruto !== 'pg_dump') throw new Error('--formato deve ser json ou pg_dump.');
  await executarBackup({ formato: bruto as Formato | undefined, manter: lerManter() });
}

if (require.main === module) {
  main().catch((err: unknown) => {
    console.error('Falha no backup:', err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
