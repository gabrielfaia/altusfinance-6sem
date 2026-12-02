// Uso: npm run db:restore -- <arquivo> --yes [--sem-backup] [--permitir-producao] | --listar
import path from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import zlib from 'node:zlib';
import {
  EXT_DUMP,
  EXT_JSON,
  PASTA_BACKUPS,
  argumento,
  carregarAmbiente,
  encontrarBinario,
  formatarBytes,
  lerBackupJson,
  lerConexao,
  listarBackups,
  migrationsAplicadas,
  novoPrisma,
  conferirTabelas,
  posicionais,
  restaurarJson,
  restaurarPgRestore,
  temFlag,
} from './backup-comum';
import { executarBackup } from './db-backup';

carregarAmbiente();

// INIT_CWD: pasta onde o comando npm foi digitado
function resolverArquivo(informado: string): string {
  const base = process.env.INIT_CWD ?? process.cwd();
  const candidatos = [path.resolve(base, informado), path.resolve(process.cwd(), informado), path.join(PASTA_BACKUPS, path.basename(informado))];
  const achado = candidatos.find((c) => existsSync(c));
  if (!achado) throw new Error(`Arquivo não encontrado: ${informado} (procurado também em ${PASTA_BACKUPS}).`);
  return achado;
}

function listar(): void {
  const backups = listarBackups();
  if (backups.length === 0) {
    console.log(`Nenhum backup em ${PASTA_BACKUPS}. Gere um com: npm run db:backup`);
    return;
  }
  console.log(`Backups em ${PASTA_BACKUPS} (mais recente primeiro):`);
  for (const b of backups) console.log(`  ${b.arquivo}  ${formatarBytes(b.bytes)}  ${b.modificadoEm.toLocaleString('pt-BR')}`);
}

async function main(): Promise<void> {
  if (temFlag('listar')) {
    listar();
    return;
  }

  const informado = argumento('arquivo') ?? posicionais()[0];
  if (!informado) {
    console.error('Informe o arquivo: npm run db:restore -- <arquivo> --yes   (veja os disponíveis com --listar)');
    listar();
    process.exitCode = 1;
    return;
  }
  const arquivo = resolverArquivo(informado);
  const ehDump = arquivo.endsWith(EXT_DUMP);
  if (!ehDump && !arquivo.endsWith(EXT_JSON)) throw new Error(`Extensão não reconhecida (use ${EXT_DUMP} ou ${EXT_JSON}).`);

  const conexao = lerConexao();
  console.log(`Arquivo: ${arquivo}`);
  console.log(`Destino: banco "${conexao.database}" em ${conexao.host}:${conexao.port}. TODOS os dados atuais serão substituídos.`);

  if (process.env.NODE_ENV === 'production' && !temFlag('permitir-producao')) {
    throw new Error('NODE_ENV=production: para restaurar em produção, acrescente --permitir-producao.');
  }
  if (!temFlag('yes', 'sim')) {
    console.log('Nada foi feito. Para confirmar a restauração, repita o comando com --yes.');
    process.exitCode = 1;
    return;
  }

  // Valida o arquivo antes de mexer no banco
  const prisma = novoPrisma(conexao);
  try {
    let porTabela: Map<string, string[]> | null = null;
    if (ehDump) {
      const pgRestore = encontrarBinario('pg_restore');
      if (!pgRestore) {
        throw new Error('pg_restore não encontrado (PG_BIN, C:\\Program Files\\PostgreSQL ou PATH). Instale as ferramentas cliente do PostgreSQL 16 ou use um backup .jsonl.gz.');
      }
    } else {
      const lido = lerBackupJson(zlib.gunzipSync(readFileSync(arquivo)).toString('utf8'));
      const atuais = await migrationsAplicadas(prisma, conexao);
      if (JSON.stringify(atuais) !== JSON.stringify(lido.cabecalho.migrations)) {
        throw new Error(
          'O backup foi gerado com outra versão do banco (migrations diferentes). ' +
            `Backup: ${lido.cabecalho.migrations.length} migrations; banco: ${atuais.length}. ` +
            'Aplique as mesmas migrations (npm run db:deploy) antes de restaurar.',
        );
      }
      await conferirTabelas(prisma, conexao);
      porTabela = lido.porTabela;
      console.log(`Backup de ${lido.cabecalho.geradoEm}: ${Object.entries(lido.linhas).map(([t, n]) => `${t}: ${n}`).join(' · ')}`);
    }

    if (!temFlag('sem-backup')) {
      console.log('Backup de segurança do estado atual antes de restaurar…');
      await executarBackup({ manter: Math.max(Number(process.env.BACKUP_MANTER ?? 7) || 7, 2), protegido: arquivo });
    }

    console.log('Restaurando…');
    if (ehDump) {
      const pgRestore = encontrarBinario('pg_restore');
      if (pgRestore) restaurarPgRestore(conexao, pgRestore, arquivo);
    } else if (porTabela) {
      await restaurarJson(prisma, conexao, porTabela);
    }
    console.log('Restauração concluída. Reinicie a API; todos os usuários precisarão entrar de novo se as sessões tiverem mudado.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error('Falha na restauração:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
