/**
 * Withdrawal fees (platform brief Step 13): worked out by the database, shown to the customer and confirmed before
 * anything is held, part of the amount, paid to fee_income only when the payout completes, never on reject or cancel.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { FieldCipher } from '@helogen/identity';
import { LedgerRepo, MoneyService, DemoPsp, MONEY_MESSAGES, type MoneyActor, type Controls } from '../src/index.ts';
import { PayoutService, SandboxPayoutProvider } from '../src/payout.ts';
import { withdrawalFeeSections, feeText, feeRules } from '../src/fees.ts';
import { testDb, newUser, executedRequest } from './db.ts';

const db = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const key = () => randomBytes(16).toString('hex');
const show = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
const open = { call: <T>(f: () => Promise<T>) => f() };

/** Sets one fee rule through a real two-person request, as the Admin CMS does. */
async function setFee(input: Record<string, unknown>) {
  const s = withdrawalFeeSections(db!.query).withdrawal_fees;
  const c = await s.clean(input);
  assert.ok(typeof c === 'object' && c, show(c));
  if (typeof c !== 'object' || !c) return;
  const r = await executedRequest(db!.query, 'withdrawal_fees', c.rows);
  await s.apply(c.rows, r.id);
  await r.done();
}

test('fee text', () => {
  assert.equal(feeText({ fixedMinor: 0n, percentBp: 0, maxMinor: null, currency: 'USD' }), 'no fee');
  assert.equal(feeText({ fixedMinor: 250n, percentBp: 150, maxMinor: 1000n, currency: 'USD' }), '2.50 USD + 1.5%, at most 10.00 USD');
  assert.equal(feeText({ fixedMinor: 300n, percentBp: 0, maxMinor: null, currency: 'JPY' }), '300 JPY');
});

test('fee settings section: bad input refused, rows built on the server', { skip: skip() }, async () => {
  const s = withdrawalFeeSections(db!.query).withdrawal_fees;
  for (const bad of [{ channel: 'paypal', currency: 'USD' }, { channel: 'bank', currency: 'usd' }, { channel: 'bank', currency: 'XXX' }, { channel: 'bank', currency: 'USD', fixed: '-1' },
    { channel: 'bank', currency: 'USD', fixed: '1.234' }, { channel: 'bank', currency: 'USD', percent: '10.01' }, { channel: 'bank', currency: 'USD', percent: '1e1' },
    { channel: 'bank', currency: 'USD', max: 'lots' }, { channel: 'bank', currency: 'JPY', fixed: '1.5' }, { channel: "bank'; --", currency: 'USD' }]) {
    assert.equal(typeof (await s.clean(bad)), 'string', show(bad));
  }
  assert.equal(await s.clean({ channel: 'default', currency: 'USD', fixed: '0', percent: '0' }), 'Nothing changed.');
  const ok = await s.clean({ channel: 'bkash', currency: 'USD', fixed: '1.5', percent: '0.75', max: '' });
  assert.ok(typeof ok === 'object' && ok);
  if (typeof ok === 'object' && ok) {
    assert.deepEqual(ok.rows, [{ scope: 'bkash:USD', fixed_minor: '150', percent_bp: 75, max_minor: null }]);
    assert.match(ok.summary, /bKash in USD: as every method → 1.50 USD \+ 0.75%/);
  }
  // Direct SQL cannot change a fee.
  await assert.rejects(db!.raw(`UPDATE withdrawal_fees SET fixed_minor = 1 WHERE scope = 'default:USD'`, []), /two-person/);
  await assert.rejects(db!.raw(`INSERT INTO withdrawal_fees (scope, fixed_minor) VALUES ('bank:USD', 1)`, []), /two-person/);
  await assert.rejects(db!.raw(`DELETE FROM withdrawal_fees WHERE scope = 'default:USD'`, []), /append-only/);
});

test('full flow on PostgreSQL: fee shown and confirmed, held with the amount, paid to fee income on completion, returned on reject', { skip: skip() }, async () => {
  const cipher = new FieldCipher({ k1: randomBytes(32).toString('base64') }, 'k1');
  const ledger = new LedgerRepo(db!.query);
  const psp = new DemoPsp(randomBytes(32).toString('hex'));
  const clock = { now: Date.now() };
  const bankProvider = new SandboxPayoutProvider('bank', { secret: randomBytes(32).toString('hex'), settleMs: 0, now: () => clock.now });
  const payouts = new PayoutService({ query: db!.query, ledger, providers: [bankProvider], production: false, breaker: open, checkAfterMs: 0,
    unseal: (s, u) => { try { return cipher.decrypt(s, `wd-dest:${u}`); } catch { return null; } } });
  const controls: Controls = { paused: () => false, flag: () => false };
  const money = new MoneyService({ repo: ledger, providers: [psp], controls, approvalLimitMinor: { USD: 1_000_000n },
    payouts: { channels: () => payouts.channels(), seal: (d, u) => cipher.encrypt(d, `wd-dest:${u}`) } });
  const plain = new MoneyService({ repo: ledger, providers: [psp], controls, approvalLimitMinor: { USD: 1_000_000n } });
  const a: MoneyActor = { user: await newUser(db!.raw), reauthOk: true, withdrawalLockedUntil: null };
  const w = (await money.accounts(a, [])).find((x) => x.kind === 'wallet')!;
  const dep = await money.startDeposit(a, { accountId: w.id, amount: '2000', method: 'demo_bank', idempotencyKey: key() });
  assert.ok(dep.ok); if (!dep.ok) return;
  const h = psp.finishPayment(dep.deposit.providerRef!, true, Date.now(), '9988776655')!;
  assert.equal(await money.handleWebhook('demo', h.body, { signature: h.headers['x-demo-signature']!, timestamp: h.headers['x-demo-timestamp']! }), 'ok');
  const bal = async (code: string) => BigInt(String((await db!.raw(`SELECT b.balance FROM ledger_accounts a JOIN ledger_balances b ON b.account_id = a.id WHERE a.code = $1`, [code]))[0]?.balance ?? 0));
  const wallet = `wallet:${a.user.id}:USD`;
  const route = (await money.withdrawalRoutes(a))[0]!.route;
  const ask = (amount: string, acceptFee?: string, k = key(), svc = money) => svc.requestWithdrawal(a, { accountId: w.id, amount, route, idempotencyKey: k, destination: 'City Bank, Gulshan, 1234567890', acceptFee });

  // No fee by default: nothing to confirm.
  const free = await ask('10');
  assert.ok(free.ok && free.withdrawal.feeMinor === 0n, show(free));

  // Bank in USD: 2.00 + 1 %, at most 10.00.
  await setFee({ channel: 'bank', currency: 'USD', fixed: '2', percent: '1', max: '10' });
  const before = await bal(wallet);
  const shown = await ask('100');
  assert.ok(!shown.ok && shown.code === 'fee_confirm' && 'feeMinor' in shown, show(shown));
  if (shown.ok || !('feeMinor' in shown)) return;
  assert.deepEqual([shown.feeMinor, shown.receiveMinor, shown.currency], [300n, 9_700n, 'USD']);
  assert.equal(await bal(wallet), before, 'nothing is held before the customer confirms');
  const wrong = await ask('100', '299');
  assert.ok(!wrong.ok && wrong.code === 'fee_confirm', 'a different fee is not a confirmation');
  const r = await ask('100', '300');
  assert.ok(r.ok, show(r)); if (!r.ok) return;
  assert.equal(r.withdrawal.feeMinor, 300n);
  assert.equal(await bal(wallet), before - 10_000n, 'the whole amount is held');
  const po = (await db!.raw(`SELECT amount_minor::text AS amt FROM payouts WHERE withdrawal_id = $1`, [r.withdrawal.id]))[0]!;
  assert.equal(po.amt, '9700', 'the payout sends the amount after the fee');
  // Sent and confirmed by the provider: 97.00 to the provider, 3.00 to fee income, nothing left on hold.
  const feeBefore = await bal('fee_income:USD');
  await payouts.run(); await payouts.run();
  clock.now += 1_000;
  await payouts.check(); await payouts.check();
  assert.equal((await money.getWithdrawal(a, r.withdrawal.id))!.status, 'completed');
  assert.equal(await bal('fee_income:USD') - feeBefore, 300n);
  // The cap: 2.00 + 1 % of 1,500.00 = 17.00, capped at 10.00.
  const big = await ask('1500');
  assert.ok(!big.ok && 'feeMinor' in big && big.feeMinor === 1_000n, show(big));
  // A rejected withdrawal gives back the whole amount: no fee is taken.
  const rj = await ask('1500', '1000');
  assert.ok(rj.ok, show(rj)); if (!rj.ok) return;
  const held = await bal(wallet);
  assert.ok((await money.rejectWithdrawal('x', rj.withdrawal.id, 'test')).ok);
  assert.equal(await bal(wallet), held + 150_000n);
  // The rule changes after the customer saw the fee: the new fee is shown again, nothing is held.
  await setFee({ channel: 'bank', currency: 'USD', fixed: '5', percent: '0', max: '' });
  const changed = await ask('100', '300');
  assert.ok(!changed.ok && 'feeMinor' in changed && changed.feeMinor === 500n, show(changed));
  // A fee as big as the amount: refused.
  await setFee({ channel: 'bank', currency: 'USD', fixed: '10', percent: '0', max: '' });
  const tiny = await ask('10', '1000');
  assert.ok(!tiny.ok && tiny.message === MONEY_MESSAGES.feeTooBig, show(tiny));
  // Without a payout channel (old routes), the currency's default rule applies and the provider is paid amount - fee.
  await setFee({ channel: 'default', currency: 'USD', fixed: '1', percent: '0', max: '' });
  const d1 = await plain.requestWithdrawal(a, { accountId: w.id, amount: '50', route, idempotencyKey: key(), acceptFee: '100' });
  assert.ok(d1.ok && d1.withdrawal.feeMinor === 100n && d1.withdrawal.status === 'sent', show(d1)); if (!d1.ok) return;
  const sent = await psp.getPayout(d1.withdrawal.providerRef!);
  assert.equal(sent!.amountMinor, 4_900n);
  const fb = await bal('fee_income:USD');
  const ph = psp.finishPayout(d1.withdrawal.providerRef!, true)!;
  assert.equal(await plain.handleWebhook('demo', ph.body, { signature: ph.headers['x-demo-signature']!, timestamp: ph.headers['x-demo-timestamp']! }), 'ok');
  assert.equal((await money.getWithdrawal(a, d1.withdrawal.id))!.status, 'completed');
  assert.equal(await bal('fee_income:USD') - fb, 100n);

  // The database: a fee that does not match the rule is refused; a fee cannot change later.
  await assert.rejects(db!.raw(
    `INSERT INTO withdrawals (user_id, account_id, hold_account_id, amount_minor, currency, provider, method, route, approvals_needed, idempotency_key, kyc_level, usd_minor, limit_rate_micro_usd, fee_minor, fee_scope)
     SELECT $1::uuid, $2::uuid, h.id, 1000, 'USD', 'demo', 'demo_bank', $3, 1, $4, 'full', 1000, 10000, 0, NULL FROM ledger_accounts h WHERE h.code = 'hold:USD:' || $1::uuid::text`,
    [a.user.id, w.id, route, `evil-${key()}`]), /withdrawal_fee_changed/);
  await assert.rejects(db!.raw(`UPDATE withdrawals SET fee_minor = 0 WHERE id = $1`, [r.withdrawal.id]), /fixed/);
  await assert.rejects(db!.raw(`UPDATE withdrawals SET fee_minor = amount_minor WHERE id = $1`, [r.withdrawal.id]), /fixed|below_amount/);
  assert.equal((await feeRules(db!.query)).find((x) => x.scope === 'bank:USD')!.fixedMinor, 1_000n);
  assert.deepEqual((await ledger.reconcile()).problems, []);
});
