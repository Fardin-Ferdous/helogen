/**
 * TEST-ONLY: a fresh PostgreSQL database with all migrations, in SERIALIZABLE mode (like Docker).
 *   PG_TEST_URL=postgres://user:pass@host:port/db  → real pg driver (owner's PC, CI)
 *   PG_TEST=host:port:user                          → psql command (this workspace)
 * Returns null when neither is set: money tests then SKIP, and the Phase 4 gate fails on purpose.
 */
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { withRetry, type Query } from '@helogen/identity';
import { psqlQuery } from '../../identity/test/psql-query.ts';

const dir = fileURLToPath(new URL('../../../db/migrations/', import.meta.url));
const migrations = readdirSync(dir).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort().map((f) => `${dir}${f}`);

export const MIGRATIONS_DIR = dir;
export interface TestDb { query: Query; raw: Query; close(): Promise<void> }

/** `only`: apply just the migrations it accepts (by file name), e.g. to compare against a rolled-back schema. */
export async function testDb(only?: (file: string) => boolean): Promise<TestDb | null> {
  const list = only ? migrations.filter((m) => only(m.slice(dir.length))) : migrations;
  const name = `money_${Date.now()}_${randomBytes(3).toString('hex')}`;
  if (process.env.PG_TEST_URL) {
    const req = createRequire(new URL('../../../apps/client-app/package.json', import.meta.url));
    type Pool = { query(s: string, p?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>; end(): Promise<void> };
    const pg = req('pg') as { Pool: new (o: { connectionString: string; max?: number }) => Pool };
    const admin = new pg.Pool({ connectionString: process.env.PG_TEST_URL, max: 1 });
    await admin.query(`CREATE DATABASE ${name}`);
    await admin.query(`ALTER DATABASE ${name} SET default_transaction_isolation = 'serializable'`);
    const u = new URL(process.env.PG_TEST_URL); u.pathname = `/${name}`;
    const setup = new pg.Pool({ connectionString: u.toString(), max: 1 });
    for (const m of list) await setup.query(readFileSync(m, 'utf8'));
    await setup.end();
    // Fresh connections, so database settings made by migrations (0015: planner settings) apply to every one.
    // At most 12 connections a file, and each package runs at most 3 test files at once (--test-concurrency=3 in its
    // test script): the dev sites and engines already hold ~40 of PostgreSQL's 100 connections. With 40 a file and 11
    // files at once, a full run hit "too many clients" and ran the PC out of memory (the cause of the "flaky" tests).
    const pool = new pg.Pool({ connectionString: u.toString(), max: 12 });
    const raw: Query = async (sql, params) => (await pool.query(sql, params)).rows;
    return { raw, query: withRetry(raw, { tries: 12 }), close: async () => { await pool.end(); await admin.query(`DROP DATABASE IF EXISTS ${name}`); await admin.end(); } };
  }
  if (process.env.PG_TEST) {
    const [host, port, user] = process.env.PG_TEST.split(':') as [string, string, string];
    const base = ['-h', host, '-p', port, '-U', user, '-v', 'ON_ERROR_STOP=1', '-q'];
    execFileSync('psql', [...base, '-d', 'postgres', '-c', `CREATE DATABASE ${name}`]);
    execFileSync('psql', [...base, '-d', 'postgres', '-c', `ALTER DATABASE ${name} SET default_transaction_isolation = 'serializable'`]);
    for (const m of list) execFileSync('psql', [...base, '-d', name, '-1', '-f', m]);
    const raw = psqlQuery({ host, port: Number(port), user, db: name });
    return { raw, query: withRetry(raw, { tries: 12 }), close: async () => { execFileSync('psql', [...base, '-d', 'postgres', '-c', `DROP DATABASE IF EXISTS ${name}`]); } };
  }
  return null;
}

export async function newUser(q: Query, verified = true): Promise<{ id: string; emailVerifiedAt: Date | null; status: string }> {
  const r = (await q(`INSERT INTO users (email, country, password_hash, terms_accepted_at, email_verified_at) VALUES ($1, 'BD', 'scrypt$x', now(), $2) RETURNING id`,
    [`m${randomBytes(6).toString('hex')}@example.com`, verified ? new Date() : null]))[0]!;
  return { id: String(r.id), emailVerifiedAt: verified ? new Date() : null, status: 'active' };
}

/** Limits how many promises run at once (so the test does not open thousands of connections). */
export async function pool<T>(items: readonly (() => Promise<T>)[], limit: number): Promise<T[]> {
  const out: T[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await items[i]!(); }
  }));
  return out;
}

/**
 * A real settings request (asked by finance, approved by an admin, executed) carrying `rows` for
 * `section`, as the Admin CMS makes. Returns its id and `done`, which writes the outcome (the request cannot be reused).
 */
export async function executedRequest(q: Query, section: string, rows: Record<string, unknown>[]) {
  const staff = async (role: string) => String((await q(`INSERT INTO staff_users (email, name, roles, status) VALUES ($1, 'Staff', ARRAY[$2], 'active') RETURNING id`, [`l${randomBytes(6).toString('hex')}@helogen.test`, role]))[0]!.id);
  const a = await staff('admin'), b = await staff('finance');
  const id = String((await q(`INSERT INTO approval_requests (kind, payload, reason, requested_by) VALUES ('trading_settings', $1::jsonb, 'test settings', $2) RETURNING id`,
    [JSON.stringify({ section, rows, summary: 'test' }), b]))[0]!.id);
  await q(`INSERT INTO approval_votes (request_id, staff_id, vote) VALUES ($1, $2, 'approve')`, [id, a]);
  await q(`UPDATE approval_requests SET status = 'executed', decided_at = now() WHERE id = $1`, [id]);
  return { id, done: async () => { await q(`UPDATE approval_requests SET result = '{"ok":true}'::jsonb WHERE id = $1`, [id]); } };
}

/**
 * Gives one customer their own withdrawal limits (Step 12) through a real two-person request, as the Admin CMS does.
 * null = the level's value; the default lifts them.
 */
export async function ownWithdrawalLimits(q: Query, userId: string, v: { perTx?: string | null; daily?: string | null; monthly?: string | null; count?: number | null } = { perTx: '100000000', daily: '100000000', monthly: '100000000', count: 1000 }) {
  const row = { user_id: userId, per_tx_usd_minor: v.perTx ?? null, daily_usd_minor: v.daily ?? null, monthly_usd_minor: v.monthly ?? null, daily_count: v.count ?? null, active: true, note: 'test' };
  const r = await executedRequest(q, 'client_withdrawal_limits', [row]);
  await q(`INSERT INTO client_withdrawal_limits (user_id, per_tx_usd_minor, daily_usd_minor, monthly_usd_minor, daily_count, active, note, request_id) VALUES ($1, $2, $3, $4, $5, true, 'test', $6)`,
    [userId, row.per_tx_usd_minor, row.daily_usd_minor, row.monthly_usd_minor, row.daily_count, r.id]);
  await r.done();
}
