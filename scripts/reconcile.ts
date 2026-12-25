// Checks the money ledger: every entry balances, stored balances match postings, no customer below zero.
// Run: npm run reconcile   (reads DATABASE_URL from .env). Exit code 1 if anything is wrong.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { LedgerRepo } from '../packages/money/src/repo.ts';

if (existsSync('.env')) process.loadEnvFile('.env');
const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is not set. Run start-dev.cmd once first.'); process.exit(1); }

const require = createRequire(new URL('../apps/client-app/package.json', import.meta.url));
interface PgClient { connect(): Promise<void>; query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>; end(): Promise<void> }
const pg = require('pg') as { Client: new (o: { connectionString: string }) => PgClient };
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  // Read-only: one consistent snapshot.
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const repo = new LedgerRepo(async (sql, params) => (await client.query(sql, params as unknown[])).rows);
  const { problems, totals } = await repo.reconcile();
  await client.query('COMMIT');
  console.log('Totals (minor units):', totals);
  if (problems.length) {
    console.error(`\n${problems.length} problem(s):`);
    for (const p of problems) console.error(' - ' + p);
    process.exitCode = 1;
  } else console.log('\nLedger is clean: every entry balances, balances match postings.');
} finally {
  await client.end();
}
