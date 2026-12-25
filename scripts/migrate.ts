// Applies db/migrations/*.sql in order, once each, inside a transaction per file.
// Run: npm run db:migrate   (reads DATABASE_URL from .env)
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

if (existsSync('.env')) process.loadEnvFile('.env');
const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is not set. Run: npm run dev:secrets, then npm run db:up'); process.exit(1); }

// pg is installed in the client app; load it from there.
const require = createRequire(new URL('../apps/client-app/package.json', import.meta.url));
interface PgClient { connect(): Promise<void>; query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>; end(): Promise<void> }
const pg = require('pg') as { Client: new (o: { connectionString: string }) => PgClient };
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, sha256 char(64) NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
  const done = new Map((await client.query('SELECT name, sha256 FROM schema_migrations')).rows.map((r) => [String(r.name), String(r.sha256)] as [string, string]));
  const files = readdirSync('db/migrations').filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f)).sort();
  for (const f of files) {
    const sql = readFileSync(`db/migrations/${f}`, 'utf8');
    const sum = createHash('sha256').update(sql).digest('hex');
    if (done.has(f)) {
      if (done.get(f) !== sum) throw new Error(`${f} was changed after it was applied. Add a new migration instead.`);
      continue;
    }
    await client.query('BEGIN');
    try {
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (name, sha256) VALUES ($1, $2)', [f, sum]);
      await client.query('COMMIT');
      console.log(`applied ${f}`);
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    }
  }
  console.log('database is up to date');
} finally {
  await client.end();
}
