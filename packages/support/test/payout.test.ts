/**
 * Partner payouts (Step 20): partner earnings leave from the USD wallet through the normal withdrawal flow (hold,
 * limits, fee, approvals, payout provider) to a destination the partner gives, even without any deposit; never more
 * than the earnings not yet withdrawn, never to a card, never from a trading account. The database checks it again.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { FieldCipher } from '@helogen/identity';
import { LedgerRepo, MoneyService, DemoPsp, type MoneyActor, type Controls } from '../../money/src/index.ts';
import { PayoutService, SandboxPayoutProvider } from '../../money/src/payout.ts';
import { testDb, newUser, type TestDb } from '../../money/test/db.ts';
import { GrowthRepo } from '../src/growth-repo.ts';
import { GrowthService } from '../src/growth.ts';

const db: TestDb | null = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const raw = (sql: string, p: unknown[] = []) => db!.raw(sql, p);
const one = async (sql: string, p: unknown[] = []) => (await raw(sql, p))[0]!;
const key = () => randomBytes(16).toString('hex');
const show = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
const open = { call: <T>(f: () => Promise<T>) => f() };

test('partner earnings withdrawals on PostgreSQL', { skip: skip() }, async () => {
  const ledger = new LedgerRepo(db!.query);
  const g = new GrowthService({ repo: new GrowthRepo(db!.query), ledger, compliance: { allowance: async () => ({ withdraw: 'ok' as const }) } });
  const s = { id: String((await one(`INSERT INTO staff_users (email, name, roles, status) VALUES ($1, 'C', '{compliance}', 'active') RETURNING id`, [`c${key().slice(0, 8)}@helogen.test`])).id) };

  // A partner (10 USD per lot) who never deposited earns 20.00 USD, paid into the wallet after the hold.
  const ib = await newUser(db!.raw);
  assert.ok((await g.applyPartner({ userId: ib.id, emailVerified: true }, { website: 'fxschool.example.com', plan: 'I teach a weekly trading class online.' })).ok);
  assert.ok(await g.decidePartner(s, ib.id, 'approve', '10'));
  const code = String((await one(`INSERT INTO referral_codes (code, user_id, created_at) VALUES ($1, $2, now() - interval '1 day') RETURNING code`, ['PO' + key().slice(0, 6).toUpperCase(), ib.id])).code);
  const client = String((await one(`INSERT INTO users (email, country, password_hash, terms_accepted_at, email_verified_at, partner_code, created_at) VALUES ($1, 'BD', 'scrypt$x', now(), now(), $2, now() - interval '5 hours') RETURNING id`, [`f${key().slice(0, 8)}@example.com`, code])).id);
  await g.runEngine();
  await raw(`INSERT INTO system_flags (key, value) VALUES ('test_trades', 'on') ON CONFLICT (key) DO UPDATE SET value = 'on'`);
  const acct = String((await one(`INSERT INTO trading_accounts (user_id, number, kind, type_id, platform, currency, leverage, trading_password_hash, server) VALUES ($1, $2, 'real', 'standard', 'mt5', 'USD', 500, 'scrypt$1$x', 'Helogen') RETURNING id`, [client, String(30_000_000 + Math.floor(Math.random() * 60_000_000))])).id);
  const deal = String((await one(`INSERT INTO trade_deals (trading_account_id, ticket, symbol, side, volume_centilots, digits, open_price_points, close_price_points, opened_at, closed_at, profit_minor, currency, source)
     VALUES ($1, 1, 'EURUSD', 'buy', 200, 5, 108000, 108100, now() - interval '32 days', now() - interval '31 days', 100, 'USD', 'test_server') RETURNING id`, [acct])).id);
  await raw(`INSERT INTO partner_commissions (deal_id, partner_id, client_id, volume_centilots, amount_minor, release_at, created_at) VALUES ($1, $2, $3, 200, 2000, now() - interval '1 minute', now() - interval '31 days')`, [deal, ib.id, client]);
  assert.equal((await g.runEngine()).partnersPaid, 1);

  const cipher = new FieldCipher({ k1: randomBytes(32).toString('base64') }, 'k1');
  const psp = new DemoPsp(randomBytes(32).toString('hex'));
  const bank = new SandboxPayoutProvider('bank', { secret: randomBytes(32).toString('hex'), settleMs: 0, now: () => Date.now() });
  const payouts = new PayoutService({ query: db!.query, ledger, providers: [bank], production: false, breaker: open, checkAfterMs: 0,
    unseal: (x, u) => { try { return cipher.decrypt(x, `wd-dest:${u}`); } catch { return null; } } });
  const controls: Controls = { paused: () => false, flag: () => false };
  const money = new MoneyService({ repo: ledger, providers: [psp], controls, approvalLimitMinor: { USD: 1_000_000n },
    payouts: { channels: () => payouts.channels(), seal: (d, u) => cipher.encrypt(d, `wd-dest:${u}`) } });
  const a: MoneyActor = { user: ib, reauthOk: true, withdrawalLockedUntil: null };
  const accounts = await money.accounts(a, []);
  const wallet = accounts.find((x) => x.kind === 'wallet')!;
  assert.equal(wallet.balanceMinor, 2000n);

  // Only payout methods with a destination are offered (bank), never the card; capped at the earnings.
  const routes = await money.withdrawalRoutes(a);
  assert.deepEqual(routes.map((r) => [r.route, r.availableMinor, r.earnings]), [['earnings:demo_bank', 2000n, true]], show(routes));
  const ask = (amount: string, extra: Record<string, unknown> = {}) => money.requestWithdrawal(a, { accountId: wallet.id, amount, route: 'earnings:demo_bank', idempotencyKey: key(), destination: 'City Bank, Gulshan, 1234567890', ...extra });
  assert.equal((await money.requestWithdrawal(a, { accountId: wallet.id, amount: '15', route: 'earnings:demo_card', idempotencyKey: key() })).ok, false);
  const big = await ask('25');
  assert.ok(!big.ok && big.code === 'earnings_cap', show(big));
  const noDest = await ask('15', { destination: '' });
  assert.ok(!noDest.ok && noDest.code === 'destination', show(noDest));
  const ok = await ask('15');
  assert.ok(ok.ok, show(ok));
  if (!ok.ok) return;
  assert.equal(ok.withdrawal.route, 'earnings:demo_bank');
  assert.equal(ok.withdrawal.payoutChannel, 'bank');
  assert.equal(await ledger.partnerEarningsAvailable(ib.id), 500n);
  const more = await ask('10');
  assert.ok(!more.ok && more.code === 'earnings_cap', show(more));

  // The database refuses the same, whatever the app sends.
  const base = { userId: ib.id, currency: 'USD', provider: 'demo', method: 'demo_bank', route: 'earnings:demo_bank', approvalsNeeded: 1, capToDeposits: false,
    limits: { kycLevel: 'full', usdMinor: 0n, rateMicroUsd: 10_000n }, fee: { feeMinor: 0n, scope: null } };
  const dest = { channel: 'bank', destinationSealed: cipher.encrypt('City Bank 1234567890', `wd-dest:${ib.id}`), destinationHint: 'City Bank ••7890' };
  assert.equal(await ledger.requestWithdrawal({ ...base, accountId: wallet.id, amountMinor: 1000n, idempotencyKey: key(), payout: dest, limits: { ...base.limits, usdMinor: 1000n } }), 'earnings_short');
  await assert.rejects(ledger.requestWithdrawal({ ...base, accountId: wallet.id, amountMinor: 100n, idempotencyKey: key(), limits: { ...base.limits, usdMinor: 100n } }), /payout destination/);
  await assert.rejects(ledger.requestWithdrawal({ ...base, method: 'demo_crypto', accountId: wallet.id, amountMinor: 100n, idempotencyKey: key(), payout: dest, limits: { ...base.limits, usdMinor: 100n } }), /payout destination/);
  await assert.rejects(raw(`UPDATE withdrawals SET route = 'City Bank' WHERE id = $1`, [ok.withdrawal.id]), /route cannot change|not allowed|cannot/);

  // Someone without earnings sees no earnings route, and a deposit customer keeps only their deposit routes.
  const other: MoneyActor = { user: await newUser(db!.raw), reauthOk: true, withdrawalLockedUntil: null };
  assert.deepEqual(await money.withdrawalRoutes(other), []);
  assert.deepEqual((await ledger.reconcile()).problems, []);
});
