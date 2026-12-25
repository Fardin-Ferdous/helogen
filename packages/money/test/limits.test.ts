/**
 * Withdrawal limits (platform brief Step 12): per verification level and per customer, counted in USD at a saved rate,
 * checked by the database when the withdrawal (and its hold) is written, under a per-customer lock.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { LedgerRepo, MoneyService, DemoPsp, MONEY_MESSAGES, type MoneyActor, type Controls, type Compliance } from '../src/index.ts';
import { usdMinorFor, withdrawalLimitSections, levelLimits, limitUse, limitText, usdText } from '../src/limits.ts';
import { testDb, newUser } from './db.ts';

const db = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const key = () => randomBytes(16).toString('hex');
const show = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));

test('USD amount for the limits: rounded up, never under-counted', () => {
  assert.equal(usdMinorFor(100n, 10_000n), 100n, 'USD 1.00 = 100 cents');
  assert.equal(usdMinorFor(100n, 12_000n), 120n, 'EUR 1.00 counts as USD 1.20');
  assert.equal(usdMinorFor(1n, 130n), 1n, 'one paisa of INR still counts one cent');
  assert.equal(usdMinorFor(0n, 130n), 0n);
  assert.equal(usdText(null), 'no limit');
  assert.equal(usdText(1_000_050n), '10,000.50 USD');
  assert.equal(limitText({ perTxUsdMinor: 100n, dailyUsdMinor: null, monthlyUsdMinor: 0n, dailyCount: null }), 'at once 1 USD, a day no limit, 30 days 0 USD, any number a day');
});

test('settings sections: bad input refused, rows built on the server', { skip: skip() }, async () => {
  const known = await newUser(db!.raw);
  const s = withdrawalLimitSections(db!.query, async (id) => id === known.id);
  const lv = (x: Record<string, unknown>) => s.withdrawal_limits.clean({ level: 'full', perTx: '10000', daily: '20000', monthly: '100000', count: '5', ...x });
  assert.equal(await lv({}), 'Nothing changed.', 'the defaults are the seeded row');
  for (const bad of [{ level: 'gold' }, { perTx: '-1' }, { daily: '1e9' }, { monthly: '10.555' }, { perTx: '99999999999' }, { count: '1001' }, { count: '2.5' }, { daily: '500', monthly: '400' }, { perTx: "1; DROP TABLE x" }]) {
    assert.equal(typeof (await lv(bad)), 'string', show(bad));
  }
  const ok = await lv({ perTx: '5,000.50', daily: '', count: '' });
  assert.ok(typeof ok === 'object' && ok);
  if (typeof ok !== 'object' || !ok) return;
  assert.deepEqual(ok.rows, [{ kyc_level: 'full', per_tx_usd_minor: '500050', daily_usd_minor: null, monthly_usd_minor: '10000000', daily_count: null }]);
  assert.match(ok.summary, /Fully verified.*at once 10,000 USD.*→ at once 5,000.50 USD, a day no limit/);
  const c = (x: Record<string, unknown>) => s.client_withdrawal_limits.clean({ userId: known.id, perTx: '', daily: '50000', monthly: '', count: '', active: 'true', note: 'VIP', ...x });
  assert.equal(await c({ userId: '00000000-0000-4000-8000-000000000000' }), 'No customer has this ID.');
  assert.equal(await c({ userId: "x' OR 1=1 --" }), 'No customer has this ID.');
  assert.equal(await c({ active: 'false' }), 'This customer has no own limits to switch off.');
  const cr = await c({});
  assert.ok(typeof cr === 'object' && cr);
  if (typeof cr === 'object' && cr) assert.deepEqual(cr.rows[0], { user_id: known.id, per_tx_usd_minor: null, daily_usd_minor: '5000000', monthly_usd_minor: null, daily_count: null, active: true, note: 'VIP' });
});

test('full flow on PostgreSQL: limits refuse in the database; rejected and cancelled do not count; races, replays, levels', { skip: skip() }, async () => {
  const ledger = new LedgerRepo(db!.query);
  const psp = new DemoPsp(randomBytes(32).toString('hex'));
  const controls: Controls = { paused: () => false, flag: () => false };
  let level: 'none' | 'basic' | 'full' = 'full';
  const compliance: Compliance = {
    allowance: async () => ({ deposit: 'ok', withdraw: 'ok', transfer: 'ok', depositCap: null, level }),
    withdrawalRisk: async () => ({ extraReview: false }), afterDeposit: async () => undefined,
  };
  const money = new MoneyService({ repo: ledger, providers: [psp], controls, compliance, approvalLimitMinor: { USD: 0n }, limitRatesMicroUsd: { USD: 10_000n } });
  const a: MoneyActor = { user: await newUser(db!.raw), reauthOk: true, withdrawalLockedUntil: null };
  const w = (await money.accounts(a, [])).find((x) => x.kind === 'wallet')!;
  const dep = await money.startDeposit(a, { accountId: w.id, amount: '50000', method: 'demo_bank', idempotencyKey: key() });
  assert.ok(dep.ok); if (!dep.ok) return;
  const h = psp.finishPayment(dep.deposit.providerRef!, true, Date.now(), '9988776655')!;
  assert.equal(await money.handleWebhook('demo', h.body, { signature: h.headers['x-demo-signature']!, timestamp: h.headers['x-demo-timestamp']! }), 'ok');
  const route = (await money.withdrawalRoutes(a)).find((r) => r.method === 'demo_bank')!.route;
  const ask = (amount: string, k = key()) => money.requestWithdrawal(a, { accountId: w.id, amount, route, idempotencyKey: k });
  const bal = async () => (await money.accounts(a, [])).find((x) => x.kind === 'wallet')!.balanceMinor;

  // Defaults for fully verified: 10,000 at once, 20,000 a day, 5 a day.
  const once = await ask('10000.01');
  assert.ok(!once.ok && once.code === 'limit' && once.message === MONEY_MESSAGES.limitOnce, show(once));
  assert.equal(await bal(), 5_000_000n, 'a refused withdrawal holds nothing');
  const k1 = key();
  const w1 = await ask('10000', k1);
  assert.ok(w1.ok, show(w1)); if (!w1.ok) return;
  assert.equal((await db!.raw(`SELECT kyc_level, usd_minor::text AS u, limit_rate_micro_usd::text AS r FROM withdrawals WHERE id = $1`, [w1.withdrawal.id]))[0]!.u, '1000000');
  const w2 = await ask('9000');
  assert.ok(w2.ok, show(w2)); if (!w2.ok) return;
  const day = await ask('1000.01');
  assert.ok(!day.ok && day.message === MONEY_MESSAGES.limitDay, show(day));
  // A repeat of an accepted request returns it, it is not refused or counted again.
  const again = await ask('10000', k1);
  assert.ok(again.ok && again.withdrawal.id === w1.withdrawal.id, show(again));
  assert.deepEqual(await limitUse(db!.query, a.user.id), { dayUsdMinor: 1_900_000n, monthUsdMinor: 1_900_000n, dayCount: 2 });
  // Cancelled (by the customer) and rejected (by staff) withdrawals give the room back.
  assert.ok((await money.cancelWithdrawal(a, w2.withdrawal.id)).ok);
  assert.ok((await money.rejectWithdrawal('x', w1.withdrawal.id, 'test')).ok);
  assert.deepEqual(await limitUse(db!.query, a.user.id), { dayUsdMinor: 0n, monthUsdMinor: 0n, dayCount: 0 });

  // Two requests at the same moment: each fits alone, not both together. Exactly one is written.
  const both = await Promise.all([ask('10000'), ask('10000'), ask('10000')]);
  assert.equal(both.filter((r) => r.ok).length, 2, show(both));
  assert.ok(both.filter((r) => !r.ok).every((r) => !r.ok && r.message === MONEY_MESSAGES.limitDay), show(both));
  assert.equal(await bal(), 3_000_000n);
  for (const r of both) if (r.ok) assert.ok((await money.cancelWithdrawal(a, r.withdrawal.id)).ok);

  // Count: 5 a day (cancelled ones do not count).
  const small = [] as string[];
  for (let i = 0; i < 5; i++) { const r = await ask('10'); assert.ok(r.ok, show(r)); if (r.ok) small.push(r.withdrawal.id); }
  const sixth = await ask('10');
  assert.ok(!sixth.ok && sixth.message === MONEY_MESSAGES.limitCount, show(sixth));
  for (const id of small) assert.ok((await money.cancelWithdrawal(a, id)).ok);

  // Other levels cannot withdraw (0); a currency without a rate is not open.
  level = 'basic';
  const basic = await ask('10');
  assert.ok(!basic.ok && basic.message === MONEY_MESSAGES.limitOnce, show(basic));
  level = 'full';
  const noRate = new MoneyService({ repo: ledger, providers: [psp], controls, compliance, limitRatesMicroUsd: { EUR: 12_000n } });
  const nr = await noRate.requestWithdrawal(a, { accountId: w.id, amount: '10', route, idempotencyKey: key() });
  assert.ok(!nr.ok && nr.code === 'limit_currency', show(nr));

  // The database: no limit fields, a smaller USD amount than the rate gives, or changing them later is refused.
  const ins = (cols: string, vals: string, k: string) => db!.raw(
    `INSERT INTO withdrawals (user_id, account_id, hold_account_id, amount_minor, currency, provider, method, route, approvals_needed, idempotency_key${cols})
     SELECT $1::uuid, $2::uuid, h.id, 100, 'USD', 'demo', 'demo_bank', $3, 1, $4${vals} FROM ledger_accounts h WHERE h.code = 'hold:USD:' || $1::uuid::text`, [a.user.id, w.id, route, k]);
  await assert.rejects(ins('', '', `evil-${key()}`), /withdrawal_limit_unknown|limit_fields/);
  await assert.rejects(ins(', kyc_level, usd_minor, limit_rate_micro_usd', `, 'full', 1, 10000`, `evil-${key()}`), /does not match the saved rate/);
  await assert.rejects(db!.raw(`UPDATE withdrawals SET usd_minor = 0 WHERE id = $1`, [w1.withdrawal.id]), /fixed/);
  await assert.rejects(db!.raw(`UPDATE withdrawal_limits SET per_tx_usd_minor = NULL WHERE kyc_level = 'full'`, []), /two-person/);
  await assert.rejects(db!.raw(`DELETE FROM withdrawal_limits WHERE kyc_level = 'full'`, []), /append-only/);
  await assert.rejects(db!.raw(`INSERT INTO client_withdrawal_limits (user_id, per_tx_usd_minor) VALUES ($1, NULL)`, [a.user.id]), /two-person/);
  assert.equal((await levelLimits(db!.query)).find((l) => l.level === 'full')!.perTxUsdMinor, 1_000_000n);
  assert.deepEqual((await ledger.reconcile()).problems, []);
});
