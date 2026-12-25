/**
 * Business KPIs (Step 23): ranges checked; counts for the range and the period before; money per currency; numbers
 * as of now. Read only, counts only.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { LedgerRepo } from '../../money/src/repo.ts';
import { testDb, newUser, type TestDb } from '../../money/test/db.ts';
import { cleanRange, previousRange } from '../src/range.ts';
import { kpis, change, share } from '../src/kpis.ts';

const db: TestDb | null = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const raw = (sql: string, p: unknown[] = []) => db!.raw(sql, p);
const key = () => randomBytes(8).toString('hex');

test('ranges', () => {
  const now = new Date('2026-12-12T10:00:00Z');
  assert.deepEqual(cleanRange({}, now), { from: '2026-11-13', to: '2026-12-12', days: 30 });
  assert.deepEqual(cleanRange({ from: '2026-12-10', to: '2026-12-01' }, now), { from: '2026-12-01', to: '2026-12-10', days: 10 });
  assert.deepEqual(cleanRange({ from: '2026-12-05' }, now), { from: '2026-12-05', to: '2026-12-12', days: 8 });
  assert.deepEqual(cleanRange({ from: '2026-02-30', to: "x'; DROP TABLE users; --" }, now), { from: '2026-11-13', to: '2026-12-12', days: 30 });
  assert.deepEqual(cleanRange({ from: '2020-01-01', to: '2026-12-01' }, now), { from: '2026-11-13', to: '2026-12-12', days: 30 }, 'too long');
  assert.deepEqual(cleanRange({ from: '2025-12-12', to: '2026-12-12' }, now).days, 366);
  assert.deepEqual(previousRange({ from: '2026-12-01', to: '2026-12-10', days: 10 }), { from: '2026-11-21', to: '2026-11-30', days: 10 });
  assert.equal(change(150, 100), 50);
  assert.equal(change(0n, 0n), null);
  assert.equal(change(50, 200), -75);
  assert.equal(share(1, 3), 33);
  assert.equal(share(0, 0), null);
});

test('KPIs on PostgreSQL', { skip: skip() }, async () => {
  const today = new Date().toISOString().slice(0, 10);
  const range = cleanRange({ from: today, to: today });
  const zero = await kpis(db!.query, range);

  // Two sign-ups today (one confirmed), one yesterday; one identity approved today.
  const a = await newUser(db!.raw);
  await raw(`INSERT INTO users (email, country, password_hash, terms_accepted_at) VALUES ($1, 'BD', 'scrypt$x', now())`, [`k${key()}@example.com`]);
  await raw(`INSERT INTO users (email, country, password_hash, terms_accepted_at, created_at) VALUES ($1, 'BD', 'scrypt$x', now(), now() - interval '1 day')`, [`y${key()}@example.com`]);
  await raw(`INSERT INTO kyc_submissions (user_id, kind, doc_type, vendor, status, decided_at) VALUES ($1, 'identity', 'passport', 'vendor_x', 'approved', now())`, [a.id]);

  // A first deposit today (USD 50.00) and a withdrawal waiting.
  const l = new LedgerRepo(db!.query);
  await l.ensureClearing('demo', 'USD');
  const w = await l.ensureWallet(a.id, 'USD');
  const d = await l.createDeposit({ userId: a.id, accountId: w, amountMinor: 5_000n, currency: 'USD', provider: 'demo', method: 'demo_card', idempotencyKey: key() + key() });
  assert.ok(typeof d === 'object');
  const ref = `ref_${key()}`;
  assert.ok(await l.depositPending(d.id, ref));
  assert.ok(await l.confirmDeposit(d.id, { amountMinor: 5_000n, currency: 'USD', providerRef: ref, route: 'Test card', payerHash: randomBytes(32).toString('hex') }));
  await l.ensureHold('USD', a.id);
  const fee = await l.withdrawalFee(null, 'USD', 1_500n);
  const wd = await l.requestWithdrawal({ userId: a.id, accountId: w, amountMinor: 1_500n, currency: 'USD', provider: 'demo', method: 'demo_card', route: 'Test card', approvalsNeeded: 1,
    idempotencyKey: key(), capToDeposits: true, limits: { kycLevel: 'full', usdMinor: 1_500n, rateMicroUsd: 10_000n }, fee });
  assert.ok(typeof wd === 'object', String(wd));

  // A real-account trade closed today (1.50 lots), a demo trade, and one closed yesterday.
  await raw(`INSERT INTO system_flags (key, value) VALUES ('test_trades', 'on') ON CONFLICT (key) DO UPDATE SET value = 'on'`);
  const acct = async (kind: string) => String((await raw(`INSERT INTO trading_accounts (user_id, number, kind, type_id, platform, currency, leverage, trading_password_hash, server, demo_balance_minor)
    VALUES ($1, $2, $3, 'standard', 'mt5', 'USD', 500, 'scrypt$1$x', 'Helogen', CASE WHEN $3 = 'demo' THEN 0 END) RETURNING id`, [a.id, String(30_000_000 + Math.floor(Math.random() * 60_000_000)), kind]))[0]!.id);
  const real = await acct('real'), demo = await acct('demo');
  let t = 1;
  const deal = (ac: string, vol: number, ago: string, src: string) => raw(`INSERT INTO trade_deals (trading_account_id, ticket, symbol, side, volume_centilots, digits, open_price_points, close_price_points, opened_at, closed_at, profit_minor, currency, source)
    VALUES ($1, $2, 'EURUSD', 'buy', $3, 5, 108000, 108100, now() - $4::interval - interval '1 minute', now() - $4::interval, 100, 'USD', $5)`, [ac, t++, vol, ago, src]);
  await deal(real, 150, '1 second', 'test_server');
  await deal(demo, 100, '1 second', 'demo_sim');

  const k = await kpis(db!.query, range);
  const d0 = (x: number) => x; // readability
  assert.equal(k.current.signups - zero.current.signups, d0(2));
  assert.equal(k.current.emailConfirmed - zero.current.emailConfirmed, 1);
  assert.equal(k.current.idApproved - zero.current.idApproved, 1);
  assert.equal(k.current.firstDepositors - zero.current.firstDepositors, 1);
  assert.equal(k.current.activeTraders - zero.current.activeTraders, 1);
  assert.equal(k.current.realCentilots - zero.current.realCentilots, 150, 'demo not counted');
  assert.equal(k.current.realTrades - zero.current.realTrades, 1);
  assert.ok(k.before.signups >= 1, 'yesterday is in the period before');
  const usd = k.money.find((m) => m.currency === 'USD')!;
  assert.equal(usd.depositMinor - (zero.money.find((m) => m.currency === 'USD')?.depositMinor ?? 0n), 5_000n);
  assert.equal(usd.netMinor, usd.depositMinor - usd.withdrawalMinor);
  const waiting = k.now.waitingWithdrawals.find((x) => x.currency === 'USD')!;
  assert.ok(waiting.count >= 1 && waiting.amountMinor >= 1_500n);
  assert.equal(k.now.customers - zero.now.customers, 3);
  assert.deepEqual(k.previous, previousRange(range));
  const td = k.daily.find((x) => x.day === today)!;
  assert.equal(td.signups, k.current.signups, 'one day: the day line is the total');
  assert.equal(td.firstDepositors, k.current.firstDepositors);

  // A second approval of the same person's identity later does not count again.
  await raw(`INSERT INTO kyc_submissions (user_id, kind, doc_type, vendor, status, decided_at) VALUES ($1, 'identity', 'id_card', 'vendor_x', 'approved', now())`, [a.id]);
  assert.equal((await kpis(db!.query, range)).current.idApproved, k.current.idApproved);
});
