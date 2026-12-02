import EmbeddedPostgres from 'embedded-postgres';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
try {
  process.loadEnvFile(path.join(root, '.env'));
} catch {
  // sem .env: usa os padrões abaixo
}

const user = process.env.POSTGRES_USER ?? 'altus';
const password = process.env.POSTGRES_PASSWORD ?? 'altus_dev_local';
const database = process.env.POSTGRES_DB ?? 'altus_finance';
const port = Number(process.env.POSTGRES_PORT ?? 5432);
const databaseDir = path.join(root, '.pgdata');

// No Windows o initdb usaria WIN1252 por padrão
const pg = new EmbeddedPostgres({
  databaseDir,
  user,
  password,
  port,
  persistent: true,
  initdbFlags: ['--encoding=UTF8', '--locale=C'],
});

if (!existsSync(path.join(databaseDir, 'PG_VERSION'))) {
  console.log('Inicializando cluster em', databaseDir);
  await pg.initialise();
}
await pg.start();
try {
  await pg.createDatabase(database);
  console.log(`Banco "${database}" criado.`);
} catch {
  // já existe
}
console.log(`PostgreSQL pronto em localhost:${port} (banco ${database}). Ctrl+C para parar.`);

const stop = async () => {
  await pg.stop();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
setInterval(() => {}, 1 << 30);
