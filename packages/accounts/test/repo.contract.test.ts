/**
 * Storage rules for trading accounts, run on MemoryAccountsRepo and real PostgreSQL.
 * PostgreSQL runs when PG_TEST=host:port:user (psql) or PG_TEST_URL=postgres://… (pg driver) is set.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID } from 'node:crypto';
import { MemoryAccountsRepo, PgAccountsRepo, type AccountsRepo, type NewAccount } from '../src/repo.ts';
import { psqlQuery } from '../../identity/test/psql-query.ts';
import { withRetry, type Query } from '@helogen/identity';

const MIGRATIONS = ['0001_identity.sql', '0002_accounts.sql'].map((f) => fileURLToPath(new URL(`../../../db/migrations/${f}`, import.meta.url)));

interface Target { name: string; make: () => Promise<{ repo: AccountsRepo; newUser: () => Promise<string> }> }
const targets: Target[] = [{ name: 'memory', make: async () => ({ repo: new MemoryAccountsRepo(), newUser: async () => randomUUID() }) }];
const cleanups: (() => Promise<void>)[] = [];

function pgTarget(name: string, q: Query): { repo: AccountsRepo; newUser: () => Promise<string> } {
  return {
    repo: new PgAccountsRepo(withRetry(q)),
    newUser: async () => String((await q(`INSERT INTO users (email, country, password_hash, terms_accepted_at) VALUES ($1, 'BD', 'scrypt$1$x', now()) RETURNING id`, [`u${randomBytes(5).toString('hex')}@example.com`]))[0]!.id),
  };
}

if (process.env.PG_TEST) {
  const [host, port, user] = process.env.PG_TEST.split(':') as [string, string, string];
  targets.push({
    name: 'postgres (psql)',
    make: async () => {
      const db = `acct_${Date.now()}_${randomBytes(3).toString('hex')}`;
      const base = ['-h', host, '-p', port, '-U', user, '-v', 'ON_ERROR_STOP=1', '-q'];
      execFileSync('psql', [...base, '-d', 'postgres', '-c', `CREATE DATABASE ${db}`]);
      // Same strict mode as infra/docker/docker-compose.yml, so retry handling is tested.
      execFileSync('psql', [...base, '-d', 'postgres', '-c', `ALTER DATABASE ${db} SET default_transaction_isolation = 'serializable'`]);
      for (const m of MIGRATIONS) execFileSync('psql', [...base, '-d', db, '-1', '-f', m]);
      return pgTarget('psql', psqlQuery({ host, port: Number(port), user, db }));
    },
  });
}
if (process.env.PG_TEST_URL) {
  const url = process.env.PG_TEST_URL;
  targets.push({
    name: 'postgres (pg driver)',
    make: async () => {
      const req = createRequire(new URL('../../../apps/client-app/package.json', import.meta.url));
      type Pool = { query(s: string, p?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>; end(): Promise<void> };
      const pg = req('pg') as { Pool: new (o: { connectionString: string; max?: number }) => Pool };
      const db = `acct_${Date.now()}_${randomBytes(3).toString('hex')}`;
      const admin = new pg.Pool({ connectionString: url, max: 1 });
      await admin.query(`CREATE DATABASE ${db}`);
      const u = new URL(url); u.pathname = `/${db}`;
      const pool = new pg.Pool({ connectionString: u.toString(), max: 8 });
      for (const m of MIGRATIONS) await pool.query(readFileSync(m, 'utf8'));
      cleanups.push(async () => { await pool.end(); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); });
      return pgTarget('pg', async (sql, params) => (await pool.query(sql, params)).rows);
    },
  });
}
after(async () => { for (const c of cleanups) await c(); });

let seq = 0;
const acct = (userId: string, over: Partial<NewAccount> = {}): NewAccount => ({
  userId, number: String(30_000_000 + (++seq) * 7 + Math.floor(Math.random() * 5)), kind: 'demo', typeId: 'standard', platform: 'mt5',
  currency: 'USD', leverage: 500, nickname: '', tradingPasswordHash: 'scrypt$1$x', demoBalanceMinor: 1_000_000n, server: 'Helogen-Demo', ...over,
});

for (const target of targets) {
  describe(`accounts repo: ${target.name}`, () => {
    let repo: AccountsRepo; let newUser: () => Promise<string>;
    before(async () => { ({ repo, newUser } = await target.make()); });

    test('create, list and get only return the owner\'s accounts', async () => {
      const alice = await newUser(); const bob = await newUser();
      const a = await repo.create(acct(alice), 20);
      assert.ok(typeof a === 'object');
      assert.equal((await repo.list(alice)).length, 1);
      assert.equal((await repo.list(bob)).length, 0);
      assert.equal(await repo.get(bob, a.id), null, 'Bob cannot read Alice\'s account');
      assert.equal(await repo.get(alice, 'not-a-uuid'), null);
      assert.equal((await repo.get(alice, a.id))!.demoBalanceMinor, 1_000_000n);
      // The staff panel reads accounts too: no read ever carries the trading password hash.
      for (const row of [a, (await repo.get(alice, a.id))!, ...(await repo.list(alice))]) assert.ok(!('tradingPasswordHash' in row) && !('trading_password_hash' in row));
    });

    test('attack: another user cannot change or archive an account', async () => {
      const alice = await newUser(); const bob = await newUser();
      const a = await repo.create(acct(alice), 20) as Exclude<Awaited<ReturnType<AccountsRepo['create']>>, string>;
      assert.equal(await repo.setNickname(bob, a.id, 'pwned'), false);
      assert.equal(await repo.setLeverage(bob, a.id, 2000), false);
      assert.equal(await repo.setTradingPassword(bob, a.id, 'scrypt$1$evil'), false);
      assert.equal(await repo.setDemoBalance(bob, a.id, 1n), false);
      assert.equal(await repo.archive(bob, a.id, new Date()), false);
      const still = (await repo.get(alice, a.id))!;
      assert.equal(still.nickname, ''); assert.equal(still.leverage, 500); assert.equal(still.status, 'active');
    });

    test('demo balance only on demo accounts; archived accounts are frozen', async () => {
      const u = await newUser();
      const real = await repo.create(acct(u, { kind: 'real', demoBalanceMinor: null, server: 'Helogen-Real' }), 20) as { id: string };
      assert.equal(await repo.setDemoBalance(u, real.id, 5n), false);
      const demo = await repo.create(acct(u), 20) as { id: string };
      assert.equal(await repo.archive(u, demo.id, new Date()), true);
      assert.equal(await repo.archive(u, demo.id, new Date()), false, 'already archived');
      assert.equal(await repo.setLeverage(u, demo.id, 100), false);
      assert.equal(await repo.setDemoBalance(u, demo.id, 5n), false);
      assert.equal(await repo.reinstate(u, demo.id, 20), 'ok');
      assert.equal(await repo.reinstate(u, demo.id, 20), 'missing', 'already active');
    });

    test('active-account limit holds, also under racing requests', async () => {
      const u = await newUser();
      const results = await Promise.all(Array.from({ length: 6 }, () => repo.create(acct(u), 3)));
      assert.equal(results.filter((r) => typeof r === 'object').length, 3);
      assert.equal(results.filter((r) => r === 'limit').length, 3);
      const first = results.find((r) => typeof r === 'object') as { id: string };
      assert.equal(await repo.archive(u, first.id, new Date()), true);
      assert.ok(typeof (await repo.create(acct(u), 3)) === 'object', 'archiving frees a slot');
      assert.equal(await repo.reinstate(u, first.id, 3), 'limit', 'reinstating respects the limit');
      const realOk = await repo.create(acct(u, { kind: 'real', demoBalanceMinor: null }), 3);
      assert.ok(typeof realOk === 'object', 'limits are per kind');
    });

    test('duplicate account number is reported, not crashed', async () => {
      const u = await newUser();
      const a = acct(u);
      assert.ok(typeof (await repo.create(a, 20)) === 'object');
      assert.equal(await repo.create({ ...a }, 20), 'number_taken');
      assert.equal((await repo.list(u)).length, 1, 'counter not left wrong');
      assert.ok(typeof (await repo.create(acct(u), 2)) === 'object', 'the failed attempt did not use a slot');
    });

    test('history and outbox', async () => {
      const u = await newUser(); const other = await newUser();
      const a = await repo.create(acct(u), 20) as { id: string };
      await repo.addEvent(u, a.id, 'open', { x: 1 }, new Date('2026-12-07T10:00:00Z'));
      await repo.addEvent(u, a.id, 'rename', { nickname: '<b>hi</b>' }, new Date('2026-12-07T10:01:00Z'));
      const ev = await repo.listEvents(u, a.id, 10);
      assert.deepEqual(ev.map((e) => e.action), ['rename', 'open']);
      assert.equal(ev[0]!.details.nickname, '<b>hi</b>', 'stored as plain text');
      assert.equal((await repo.listEvents(other, a.id, 10)).length, 0, 'history is private too');
      assert.equal(await repo.enqueue(`k-${a.id}`, 'trading', { a: 1 }), true);
      assert.equal(await repo.enqueue(`k-${a.id}`, 'trading', { a: 1 }), false);
    });
  });
}
