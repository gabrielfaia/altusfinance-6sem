import { spawnSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { once } from 'node:events';
import { finished } from 'node:stream/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { PrismaClient } from '@prisma/client';

export const RAIZ = path.resolve(__dirname, '..');
export const PASTA_BACKUPS = path.join(RAIZ, 'backups');
export const PREFIXO = 'altus-backup-';
export const EXT_DUMP = '.dump';
export const EXT_JSON = '.jsonl.gz';
export const FORMATO_JSON = 'altus-finance-backup-json';

// Ordem de dependência das chaves estrangeiras (a restauração insere nesta ordem)
export const TABELAS = [
  'usuarios',
  'codigos_recuperacao_mfa',
  'categorias',
  'regras_categoria',
  'transacoes',
  'contas',
  'metas',
  'relatorios',
  'logs_auditoria',
] as const;

export function carregarAmbiente(): void {
  try {
    process.loadEnvFile(path.join(RAIZ, '.env'));
  } catch {
    // sem .env: variáveis podem vir do ambiente
  }
}

export function argumento(nome: string): string | undefined {
  const prefixo = `--${nome}=`;
  return process.argv.slice(2).find((a) => a.startsWith(prefixo))?.slice(prefixo.length);
}

export function temFlag(...nomes: string[]): boolean {
  const args = process.argv.slice(2);
  return nomes.some((n) => args.includes(`--${n}`));
}

export function posicionais(): string[] {
  return process.argv.slice(2).filter((a) => !a.startsWith('--'));
}

export interface Conexao {
  url: string;
  host: string;
  port: string;
  user: string;
  password: string;
  database: string;
  schema: string;
}

const IDENTIFICADOR = /^[a-z_][a-z0-9_]*$/;

export function lerConexao(): Conexao {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL não definida (.env).');
  const u = new URL(url);
  const schema = u.searchParams.get('schema') ?? 'public';
  if (!IDENTIFICADOR.test(schema)) throw new Error(`Esquema inválido em DATABASE_URL: ${schema}`);
  return {
    url,
    host: u.hostname || 'localhost',
    port: u.port || '5432',
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: decodeURIComponent(u.pathname.replace(/^\//, '')),
    schema,
  };
}

export function novoPrisma(c: Conexao): PrismaClient {
  return new PrismaClient({ datasourceUrl: c.url, log: ['warn', 'error'] });
}

function tabelaQualificada(c: Conexao, tabela: string): string {
  if (!IDENTIFICADOR.test(tabela)) throw new Error(`Nome de tabela inválido: ${tabela}`);
  return `"${c.schema}"."${tabela}"`;
}

export interface Binario {
  caminho: string;
  versaoMaior: number;
}

function versaoMaior(saida: string): number | null {
  const m = /(\d+)(?:\.\d+)?/.exec(saida.replace(/^[^)]*\)/, ''));
  return m ? Number(m[1]) : null;
}

export function encontrarBinario(nome: 'pg_dump' | 'pg_restore'): Binario | null {
  const exe = process.platform === 'win32' ? `${nome}.exe` : nome;
  const plataforma = `${process.platform === 'win32' ? 'windows' : process.platform}-${process.arch}`;
  const candidatos: string[] = [];
  if (process.env.PG_BIN) candidatos.push(path.join(process.env.PG_BIN, exe));
  candidatos.push(path.join(RAIZ, 'node_modules', '@embedded-postgres', plataforma, 'native', 'bin', exe));
  if (process.platform === 'win32') {
    for (const v of ['18', '17', '16']) candidatos.push(path.join('C:\\Program Files\\PostgreSQL', v, 'bin', exe));
  }
  candidatos.push(nome); // PATH

  for (const caminho of candidatos) {
    if (caminho !== nome && !existsSync(caminho)) continue;
    const r = spawnSync(caminho, ['--version'], { encoding: 'utf8' });
    if (r.status !== 0) continue;
    const v = versaoMaior(r.stdout);
    if (v !== null) return { caminho, versaoMaior: v };
  }
  return null;
}

export async function versaoMaiorDoServidor(prisma: PrismaClient): Promise<number> {
  const [linha] = await prisma.$queryRaw<Array<{ server_version_num: string }>>`
    SELECT current_setting('server_version_num') AS "server_version_num"`;
  return Math.floor(Number(linha?.server_version_num ?? 0) / 10000);
}

export function envComSenha(c: Conexao): NodeJS.ProcessEnv {
  // Pelo ambiente, para a senha não aparecer nos argumentos do processo
  return { ...process.env, PGPASSWORD: c.password };
}

function doisDigitos(n: number): string {
  return String(n).padStart(2, '0');
}

/** altus-backup-AAAAMMDD-HHMMSS (hora local) */
export function nomeBase(agora = new Date()): string {
  const d = agora;
  return `${PREFIXO}${d.getFullYear()}${doisDigitos(d.getMonth() + 1)}${doisDigitos(d.getDate())}-${doisDigitos(d.getHours())}${doisDigitos(d.getMinutes())}${doisDigitos(d.getSeconds())}`;
}

export function garantirPasta(): void {
  mkdirSync(PASTA_BACKUPS, { recursive: true });
}

export function listarBackups(): Array<{ arquivo: string; caminho: string; modificadoEm: Date; bytes: number }> {
  if (!existsSync(PASTA_BACKUPS)) return [];
  return readdirSync(PASTA_BACKUPS)
    .filter((f) => f.startsWith(PREFIXO) && (f.endsWith(EXT_DUMP) || f.endsWith(EXT_JSON)))
    .map((arquivo) => {
      const caminho = path.join(PASTA_BACKUPS, arquivo);
      const s = statSync(caminho);
      return { arquivo, caminho, modificadoEm: s.mtime, bytes: s.size };
    })
    .sort((a, b) => b.arquivo.localeCompare(a.arquivo)); // mais recente primeiro
}

/** Mantém os `manter` backups mais recentes (nunca apaga `protegido`). Devolve os apagados. */
export function rotacionar(manter: number, protegido?: string): string[] {
  const apagados: string[] = [];
  for (const b of listarBackups().slice(manter)) {
    if (protegido && path.resolve(b.caminho) === path.resolve(protegido)) continue;
    unlinkSync(b.caminho);
    apagados.push(b.arquivo);
  }
  return apagados;
}

export function formatarBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export type Formato = 'pg_dump' | 'json';

export async function migrationsAplicadas(prisma: PrismaClient, c: Conexao): Promise<string[]> {
  const linhas = await prisma.$queryRawUnsafe<Array<{ migration_name: string }>>(
    `SELECT "migration_name" FROM ${tabelaQualificada(c, '_prisma_migrations')}
     WHERE "finished_at" IS NOT NULL AND "rolled_back_at" IS NULL ORDER BY "migration_name"`,
  );
  return linhas.map((l) => l.migration_name);
}

/** Confere se as tabelas do banco são exatamente as conhecidas pelo formato JSON. */
export async function conferirTabelas(prisma: PrismaClient, c: Conexao): Promise<void> {
  const linhas = await prisma.$queryRaw<Array<{ table_name: string }>>`
    SELECT "table_name" FROM information_schema.tables
    WHERE "table_schema" = ${c.schema} AND "table_type" = 'BASE TABLE'`;
  const noBanco = new Set(linhas.map((l) => l.table_name).filter((t) => t !== '_prisma_migrations'));
  const conhecidas = new Set<string>(TABELAS);
  const faltando = [...conhecidas].filter((t) => !noBanco.has(t));
  const novas = [...noBanco].filter((t) => !conhecidas.has(t));
  if (faltando.length || novas.length) {
    throw new Error(
      `As tabelas do banco não batem com a lista do backup em JSON (scripts/backup-comum.ts). ` +
        `Faltando: ${faltando.join(', ') || 'nenhuma'}. Não previstas: ${novas.join(', ') || 'nenhuma'}. ` +
        'Aplique as migrations (npm run db:deploy) ou atualize a lista TABELAS.',
    );
  }
}

export async function backupPgDump(c: Conexao, pgDump: Binario, destino: string): Promise<void> {
  const r = spawnSync(
    pgDump.caminho,
    [
      '--format=custom',
      '--no-owner',
      '--no-privileges',
      `--host=${c.host}`,
      `--port=${c.port}`,
      `--username=${c.user}`,
      `--file=${destino}`,
      c.database,
    ],
    { env: envComSenha(c), stdio: 'inherit' },
  );
  if (r.status !== 0) {
    if (existsSync(destino)) unlinkSync(destino);
    throw new Error(`pg_dump terminou com código ${r.status ?? r.signal}. Tente --formato=json.`);
  }
}

export async function backupJson(prisma: PrismaClient, c: Conexao, destino: string): Promise<Record<string, number>> {
  await conferirTabelas(prisma, c);
  const migrations = await migrationsAplicadas(prisma, c);

  const gzip = zlib.createGzip();
  const arquivo = createWriteStream(destino);
  gzip.pipe(arquivo);
  const escrever = async (texto: string): Promise<void> => {
    if (!gzip.write(texto)) await once(gzip, 'drain');
  };

  const contagem: Record<string, number> = {};
  try {
    await escrever(
      `${JSON.stringify({ formato: FORMATO_JSON, versao: 1, geradoEm: new Date().toISOString(), schema: c.schema, migrations, tabelas: TABELAS })}\n`,
    );
    for (const tabela of TABELAS) {
      contagem[tabela] = 0;
      let ultimoId = 0;
      // Paginação por id (keyset)
      for (;;) {
        const linhas = await prisma.$queryRawUnsafe<Array<{ id: number; linha: string }>>(
          `SELECT t."id" AS "id", row_to_json(t)::text AS "linha" FROM ${tabelaQualificada(c, tabela)} t
           WHERE t."id" > $1 ORDER BY t."id" LIMIT 2000`,
          ultimoId,
        );
        if (linhas.length === 0) break;
        for (const l of linhas) await escrever(`${tabela}\t${l.linha}\n`);
        contagem[tabela] += linhas.length;
        ultimoId = Number(linhas[linhas.length - 1].id);
      }
    }
    // Rodapé: a restauração confere que o arquivo chegou inteiro
    await escrever(`${JSON.stringify({ fim: true, linhas: contagem })}\n`);
    gzip.end();
    await finished(arquivo);
  } catch (err) {
    gzip.destroy();
    arquivo.destroy();
    if (existsSync(destino)) unlinkSync(destino);
    throw err;
  }
  return contagem;
}

export function restaurarPgRestore(c: Conexao, pgRestore: Binario, arquivo: string): void {
  const r = spawnSync(
    pgRestore.caminho,
    [
      '--clean',
      '--if-exists',
      '--no-owner',
      '--no-privileges',
      '--single-transaction',
      `--host=${c.host}`,
      `--port=${c.port}`,
      `--username=${c.user}`,
      `--dbname=${c.database}`,
      arquivo,
    ],
    { env: envComSenha(c), stdio: 'inherit' },
  );
  if (r.status !== 0) throw new Error(`pg_restore terminou com código ${r.status ?? r.signal}. Nada foi alterado (transação única).`);
}

interface CabecalhoJson {
  formato: string;
  versao: number;
  geradoEm: string;
  migrations: string[];
}

export function lerBackupJson(conteudo: string): { cabecalho: CabecalhoJson; porTabela: Map<string, string[]>; linhas: Record<string, number> } {
  const linhas = conteudo.split('\n').filter((l) => l.length > 0);
  if (linhas.length < 2) throw new Error('Arquivo de backup vazio ou incompleto.');

  const cabecalho = JSON.parse(linhas[0]) as CabecalhoJson;
  if (cabecalho.formato !== FORMATO_JSON || cabecalho.versao !== 1) throw new Error('Arquivo não é um backup JSON do Altus Finance.');

  const rodape = JSON.parse(linhas[linhas.length - 1]) as { fim?: boolean; linhas?: Record<string, number> };
  if (rodape.fim !== true || !rodape.linhas) throw new Error('Backup incompleto (sem rodapé): o arquivo pode ter sido truncado.');

  const porTabela = new Map<string, string[]>();
  for (const linha of linhas.slice(1, -1)) {
    const tab = linha.indexOf('\t');
    if (tab <= 0) throw new Error('Linha inválida no backup.');
    const tabela = linha.slice(0, tab);
    if (!(TABELAS as readonly string[]).includes(tabela)) throw new Error(`Tabela desconhecida no backup: ${tabela}`);
    const lista = porTabela.get(tabela) ?? [];
    lista.push(linha.slice(tab + 1));
    porTabela.set(tabela, lista);
  }
  for (const [tabela, qtd] of Object.entries(rodape.linhas)) {
    if ((porTabela.get(tabela)?.length ?? 0) !== qtd) throw new Error(`Backup inconsistente: ${tabela} deveria ter ${qtd} linhas.`);
  }
  return { cabecalho, porTabela, linhas: rodape.linhas };
}

/** Apaga os dados atuais e insere os do backup numa única transação. */
export async function restaurarJson(prisma: PrismaClient, c: Conexao, porTabela: Map<string, string[]>): Promise<void> {
  await prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe(`TRUNCATE ${TABELAS.map((t) => tabelaQualificada(c, t)).join(', ')} RESTART IDENTITY CASCADE`);
      for (const tabela of TABELAS) {
        const nome = tabelaQualificada(c, tabela);
        const linhas = porTabela.get(tabela) ?? [];
        for (let i = 0; i < linhas.length; i += 500) {
          const lote = `[${linhas.slice(i, i + 500).join(',')}]`;
          await tx.$executeRawUnsafe(`INSERT INTO ${nome} SELECT * FROM json_populate_recordset(NULL::${nome}, $1::json)`, lote);
        }
        // Próximo id = maior id + 1
        await tx.$queryRawUnsafe(
          `SELECT setval(pg_get_serial_sequence($1, 'id'), COALESCE((SELECT MAX("id") FROM ${nome}), 0) + 1, false)::text AS "v"`,
          `${c.schema}.${tabela}`,
        );
      }
    },
    { timeout: 10 * 60_000, maxWait: 10_000 },
  );
}
