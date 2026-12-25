// Undoes the LAST applied migration with its down file: db/migrations/down/NNNN_name.down.sql.
// Run: npm run db:rollback   (reads DATABASE_URL from .env). One migration per run, inside one transaction.
// Migrations from 0025 on ship a down file (owner brief, 2026-12-08); older ones refuse to roll back.
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';

if (existsSync('.env')) process.loadEnvFile('.env');
const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is not set.'); process.exit(1); }
if (process.env.NODE_ENV === 'production' && process.env.ALLOW_PRODUCTION_ROLLBACK !== 'yes') {
  console.error('Refusing to roll back a production database without ALLOW_PRODUCTION_ROLLBACK=yes.');
  process.exit(1);
}

const require = createRequire(new URL('../apps/client-app/package.json', import.meta.url));
interface PgClient { connect(): Promise<void>; query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>; end(): Promise<void> }
const pg = require('pg') as { Client: new (o: { connectionString: string }) => PgClient };
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const last = (await client.query(`SELECT name FROM schema_migrations ORDER BY name DESC LIMIT 1`)).rows[0];
  if (!last) { console.log('nothing to roll back'); process.exit(0); }
  const name = String(last.name);
  const down = `db/migrations/down/${name.replace(/\.sql$/, '.down.sql')}`;
  if (!existsSync(down)) { console.error(`${name} has no down file (${down}); it cannot be rolled back.`); process.exit(1); }
  await client.query('BEGIN');
  try {
    await client.query(readFileSync(down, 'utf8'));
    await client.query('DELETE FROM schema_migrations WHERE name = $1', [name]);
    await client.query('COMMIT');
    console.log(`rolled back ${name}`);
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  }
} finally {
  await client.end();
}
