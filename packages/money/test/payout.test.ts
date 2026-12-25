/**
 * Payouts (platform brief Step 11): one payout per approved withdrawal, written by the database; sent once with its
 * key through a breaker, retried, held for staff; the result read back from the provider (webhooks only wake it up);
 * the withdrawal always follows its payout; destinations sealed; sandbox refused in production.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { FieldCipher } from '@helogen/identity';
import { LedgerRepo, MoneyService, DemoPsp, type MoneyActor, type Controls } from '../src/index.ts';
import { PayoutService, SandboxPayoutProvider, cleanDestination, channelForMethod, payoutOverview, retryPayout, type PayoutChannel } from '../src/payout.ts';
import { testDb, newUser } from './db.ts';

const db = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const key = () => randomBytes(16).toString('hex');
const show = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
const SECRET = randomBytes(32).toString('hex');
const open = { call: <T>(f: () => Promise<T>) => f() };

test('destinations: each channel checked; hostile input refused; masked hints', () => {
  assert.equal(cleanDestination('card', 'anything'), null, 'cards go back to the card');
  assert.deepEqual(cleanDestination('bkash', '+880 1712-345678'), { value: '01712345678', hint: 'bKash •••5678' });
  assert.deepEqual(cleanDestination('nagad', '01912345678'), { value: '01912345678', hint: 'Nagad •••5678' });
  assert.deepEqual(cleanDestination('crypto', '0x52908400098527886E0F7030069857D2E4169EE7'), { value: '0x52908400098527886E0F7030069857D2E4169EE7', hint: '0x5290…9EE7' });
  assert.equal((cleanDestination('crypto', 'TJRabPrwbZy45sbavfcjinPJC18kjpRTv8') as { hint: string }).hint, 'TJRabP…RTv8');
  assert.deepEqual(cleanDestination('bank', 'City Bank, Gulshan, 1234567890'), { value: 'City Bank, Gulshan, 1234567890', hint: 'Bank •••7890' });
  for (const [ch, bad] of [['bkash', '0171234567'], ['bkash', '02712345678'], ['nagad', 'abc'], ['crypto', '0x0000000000000000000000000000000000000000'], ['crypto', '0x123'],
    ['crypto', 'bc1qxyz'], ['bank', 'City Bank'], ['bank', '<script>alert(1)</script> 1234567'], ['bank', 'Bank 123456‮'], ['bank', 'x'.repeat(121)], ['bkash', ''], ['bank', 42]] as const) {
    assert.equal(typeof cleanDestination(ch as PayoutChannel, bad), 'string', `${ch} ${String(bad)}`);
  }
  assert.equal(channelForMethod({ id: 'm1', kind: 'ewallet', name: 'bKash Merchant' }), 'bkash');
  assert.equal(channelForMethod({ id: 'm2', kind: 'ewallet', name: 'Nagad' }), 'nagad');
  assert.equal(channelForMethod({ id: 'm3', kind: 'ewallet', name: 'Rocket' }), null, 'no channel for an unknown wallet');
  assert.equal(channelForMethod({ id: 'demo_card', kind: 'card', name: 'Card' }), 'card');
});

test('sandbox provider: refused in production; same key, same payout; signed webhooks only', async () => {
  const p = new SandboxPayoutProvider('bank', { secret: SECRET, settleMs: 0 });
  assert.throws(() => new PayoutService({ query: async () => [], ledger: {} as LedgerRepo, providers: [p], production: true, breaker: open, unseal: () => null }), /production/);
  assert.throws(() => new SandboxPayoutProvider('bank', { secret: 'short' }), /32/);
  const r = { key: 'po:x', channel: 'bank' as const, amountMinor: 100n, currency: 'USD', destination: 'City Bank 123456', reference: 'x' };
  const a = await p.send(r); const b = await p.send(r);
  assert.equal(a.ref, b.ref);
  await assert.rejects(p.send({ ...r, key: 'po:y', currency: 'JPY' }), /does not pay/);
  const hook = p.webhook(a.ref);
  assert.deepEqual(p.verifyWebhook(hook.body, hook.headers, Date.now())?.ref, a.ref);
  assert.equal(p.verifyWebhook(hook.body.replace('payout', 'pay0ut'), hook.headers, Date.now()), null, 'body changed');
  assert.equal(p.verifyWebhook(hook.body, hook.headers, Date.now() + 10 * 60_000), null, 'too old');
});

test('full flow on PostgreSQL: queue, send, read back, complete; fail and refuse give the money back; held, retry, guards', { skip: skip() }, async () => {
  const cipher = new FieldCipher({ k1: randomBytes(32).toString('base64') }, 'k1');
  const ledger = new LedgerRepo(db!.query);
  const psp = new DemoPsp(SECRET);
  let clock = Date.now();
  let mode: 'ok' | 'down' | 'refuse' | 'fail' = 'ok';
  const providers = (['bank', 'card', 'crypto'] as const).map((ch) => new SandboxPayoutProvider(ch, { secret: SECRET, settleMs: 60_000, now: () => clock, mode: () => mode }));
  const bank = providers[0]!;
  const payouts = new PayoutService({ query: db!.query, ledger, providers, production: false, breaker: open, maxAttempts: 2, checkAfterMs: 0,
    unseal: (s, u) => { try { return cipher.decrypt(s, `wd-dest:${u}`); } catch { return null; } } });
  const controls: Controls = { paused: () => false, flag: () => false };
  const money = new MoneyService({ repo: ledger, providers: [psp], controls, approvalLimitMinor: { USD: 100_000n },
    payouts: { channels: () => payouts.channels(), seal: (d, u) => cipher.encrypt(d, `wd-dest:${u}`) } });
  const a: MoneyActor = { user: await newUser(db!.raw), reauthOk: true, withdrawalLockedUntil: null };
  const w = (await money.accounts(a, [])).find((x) => x.kind === 'wallet')!;
  const dep = await money.startDeposit(a, { accountId: w.id, amount: '3000', method: 'demo_bank', idempotencyKey: key() });
  assert.ok(dep.ok); if (!dep.ok) return;
  const h = psp.finishPayment(dep.deposit.providerRef!, true, Date.now(), '9988776655')!;
  assert.equal(await money.handleWebhook('demo', h.body, { signature: h.headers['x-demo-signature']!, timestamp: h.headers['x-demo-timestamp']! }), 'ok');
  const bal = async () => (await money.accounts(a, [])).find((x) => x.kind === 'wallet')!.balanceMinor;
  const routes = await money.withdrawalRoutes(a);
  assert.deepEqual(routes.map((r) => [r.payoutChannel, r.needsDestination]), [['bank', true]]);
  const route = routes[0]!.route;
  const ask = (amount: string, destination?: string) => money.requestWithdrawal(a, { accountId: w.id, amount, route, idempotencyKey: key(), destination });

  const none = await ask('100');
  assert.ok(!none.ok && none.code === 'destination');
  const bad = await ask('100', 'nope');
  assert.ok(!bad.ok && bad.code === 'destination');
  const r1 = await ask('100', 'City Bank, Gulshan, 1234567890');
  assert.ok(r1.ok, show(r1)); if (!r1.ok) return;
  assert.equal(r1.withdrawal.status, 'approved');
  assert.equal(r1.withdrawal.destinationHint, 'Bank •••7890');
  const stored = (await db!.raw(`SELECT destination_sealed FROM withdrawals WHERE id = $1`, [r1.withdrawal.id]))[0]!.destination_sealed as string;
  assert.ok(!stored.includes('1234567890'), 'the account number is sealed');
  const p1 = (await db!.raw(`SELECT id, status, channel, amount_minor::text AS amt FROM payouts WHERE withdrawal_id = $1`, [r1.withdrawal.id]))[0]!;
  assert.deepEqual([p1.status, p1.channel, p1.amt], ['queued', 'bank', '10000'], 'queued by the database with the approval');

  // Provider down: retried later; then sent once; the withdrawal follows.
  mode = 'down';
  assert.deepEqual(await payouts.run(), { sent: 0, held: 0, failed: 0, retry: 1, waiting: 0 });
  mode = 'ok';
  await db!.raw(`UPDATE payouts SET next_try_at = now() WHERE id = $1`, [p1.id]);
  assert.equal((await payouts.run()).sent, 1);
  const s1 = (await db!.raw(`SELECT p.provider, p.provider_ref, w.status, w.provider_ref AS wref FROM payouts p JOIN withdrawals w ON w.id = p.withdrawal_id WHERE p.id = $1`, [p1.id]))[0]!;
  assert.deepEqual([s1.provider, s1.status, s1.wref], ['sandbox_bank', 'sent', s1.provider_ref]);
  assert.equal(bank.destinationOf(String(s1.provider_ref)), 'City Bank, Gulshan, 1234567890', 'the provider got the real destination');
  assert.equal((await payouts.run()).sent, 0, 'never sent twice');

  // Reading back: pending until the provider has paid; then the ledger moves the held money out.
  assert.deepEqual(await payouts.check(), { completed: 0, failed: 0, pending: 1 });
  await assert.rejects(db!.raw(`UPDATE withdrawals SET status = 'rejected' WHERE id = $1`, [r1.withdrawal.id]), /already went out/, 'no reject after the money left');
  clock += 61_000;
  assert.deepEqual(await payouts.check(), { completed: 1, failed: 0, pending: 0 });
  assert.equal((await money.getWithdrawal(a, r1.withdrawal.id))!.status, 'completed');
  assert.equal(await bal(), 290_000n);
  const clearing = (await db!.raw(`SELECT b.balance::text AS b FROM ledger_accounts a JOIN ledger_balances b ON b.account_id = a.id WHERE a.code = 'psp:sandbox_bank:USD'`, []))[0]!;
  assert.equal(clearing.b, '10000', 'the money went to the payout provider');

  // Webhook: bad signature refused; a good one makes the check happen now; a replay is a duplicate.
  const r2 = await ask('50', 'City Bank, Gulshan, 1234567890');
  assert.ok(r2.ok); if (!r2.ok) return;
  await payouts.run();
  const ref2 = String((await db!.raw(`SELECT provider_ref FROM payouts WHERE withdrawal_id = $1`, [r2.withdrawal.id]))[0]!.provider_ref);
  clock += 61_000;
  const hook = bank.webhook(ref2, Date.now());
  assert.equal(await payouts.handleWebhook('sandbox_bank', hook.body, { ...hook.headers, signature: '0'.repeat(64) }), 'rejected');
  assert.equal(await payouts.handleWebhook('nobody', hook.body, hook.headers), 'rejected');
  assert.equal(await payouts.handleWebhook('sandbox_bank', hook.body, hook.headers), 'ok');
  assert.equal(await payouts.handleWebhook('sandbox_bank', hook.body, hook.headers), 'duplicate');
  assert.equal((await money.getWithdrawal(a, r2.withdrawal.id))!.status, 'completed');

  // Failed at the provider: the money comes back. Refused at send: the same.
  mode = 'fail';
  const r3 = await ask('70', 'City Bank, Gulshan, 1234567890');
  assert.ok(r3.ok); if (!r3.ok) return;
  await payouts.run(); clock += 61_000;
  assert.equal((await payouts.check()).failed, 1);
  assert.equal((await money.getWithdrawal(a, r3.withdrawal.id))!.status, 'rejected');
  mode = 'refuse';
  const r4 = await ask('80', 'City Bank, Gulshan, 1234567890');
  assert.ok(r4.ok); if (!r4.ok) return;
  assert.equal((await payouts.run()).failed, 1);
  assert.equal((await money.getWithdrawal(a, r4.withdrawal.id))!.status, 'rejected');
  assert.equal(await bal(), 285_000n, 'only the two paid withdrawals left the wallet');

  // Held after the last try; staff try again, or reject the withdrawal (payout cancelled, money back).
  mode = 'down';
  const r5 = await ask('20', 'City Bank, Gulshan, 1234567890');
  const r6 = await ask('30', 'City Bank, Gulshan, 1234567890');
  assert.ok(r5.ok && r6.ok); if (!r5.ok || !r6.ok) return;
  await payouts.run(); await db!.raw(`UPDATE payouts SET next_try_at = now() WHERE status = 'queued'`, []);
  assert.equal((await payouts.run()).held, 2);
  const staff = String((await db!.raw(`INSERT INTO staff_users (email, name, roles, status) VALUES ($1, 'Payout Test', '{finance}', 'active') RETURNING id`, [`po-${key()}@helogen.local`]))[0]!.id);
  const p5 = String((await db!.raw(`SELECT id FROM payouts WHERE withdrawal_id = $1`, [r5.withdrawal.id]))[0]!.id);
  await assert.rejects(db!.raw(`UPDATE payouts SET status = 'queued' WHERE id = $1`, [p5]), /cannot change/, 'only staff send a held payout again');
  assert.equal(await retryPayout(db!.query, 'x', staff), false);
  assert.equal(await retryPayout(db!.query, p5, staff), true);
  mode = 'ok';
  assert.equal((await payouts.run()).sent, 1);
  assert.ok(await money.rejectWithdrawal(staff, r6.withdrawal.id, 'Customer asked to stop').then((x) => x.ok));
  assert.equal((await db!.raw(`SELECT status FROM payouts WHERE withdrawal_id = $1`, [r6.withdrawal.id]))[0]!.status, 'cancelled');
  const ov = await payoutOverview(db!.query);
  const bankRow = ov.channels.find((c) => c.channel === 'bank')!;
  assert.deepEqual([bankRow.completed, bankRow.failed, bankRow.cancelled, bankRow.sent], [2, 2, 1, 1]);

  // Above the limit: no payout until an admin approves (a finance approval alone is not enough).
  const r7 = await ask('1500', 'City Bank, Gulshan, 1234567890');
  assert.ok(r7.ok && r7.withdrawal.status === 'requested'); if (!r7.ok) return;
  assert.equal((await db!.raw(`SELECT count(*)::int AS n FROM payouts WHERE withdrawal_id = $1`, [r7.withdrawal.id]))[0]!.n, 0);
  const admin = String((await db!.raw(`INSERT INTO staff_users (email, name, roles, status) VALUES ($1, 'Payout Admin', '{admin}', 'active') RETURNING id`, [`po-${key()}@helogen.local`]))[0]!.id);
  await money.approveWithdrawal(staff, r7.withdrawal.id);
  assert.equal((await db!.raw(`SELECT count(*)::int AS n FROM payouts WHERE withdrawal_id = $1`, [r7.withdrawal.id]))[0]!.n, 0, 'finance alone: still no payout');
  await money.approveWithdrawal(admin, r7.withdrawal.id);
  assert.equal((await db!.raw(`SELECT status FROM payouts WHERE withdrawal_id = $1`, [r7.withdrawal.id]))[0]!.status, 'queued');

  // Repair: a crash after the payout completed but before the ledger step is finished later.
  const p5ref = (await db!.raw(`SELECT provider_ref FROM payouts WHERE id = $1`, [p5]))[0]!.provider_ref;
  assert.ok(p5ref);
  await db!.raw(`UPDATE payouts SET status = 'completed', done_at = now() WHERE id = $1`, [p5]);
  assert.equal(await payouts.repair(), 1);
  assert.equal((await money.getWithdrawal(a, r5.withdrawal.id))!.status, 'completed');

  // The database keeps the order and the record.
  await assert.rejects(db!.raw(`UPDATE withdrawals SET status = 'sent', provider_ref = 'x' WHERE id = $1`, [r7.withdrawal.id]), /only after its payout/);
  await assert.rejects(db!.raw(`INSERT INTO payouts (withdrawal_id, channel, amount_minor, currency, idempotency_key) VALUES ($1::uuid, 'bank', 1, 'USD', 'po:' || $1::text)`, [r1.withdrawal.id]), /copies an approved withdrawal/);
  await assert.rejects(db!.raw(`UPDATE payouts SET amount_minor = 1 WHERE withdrawal_id = $1`, [r7.withdrawal.id]), /fixed/);
  await assert.rejects(db!.raw(`UPDATE payouts SET last_error = 'x' WHERE id = $1`, [p1.id]), /finished/);
  await assert.rejects(db!.raw(`DELETE FROM payouts WHERE id = $1`, [p1.id]), /append-only/);
  await assert.rejects(db!.raw(`UPDATE withdrawals SET destination_hint = 'Bank •••0000' WHERE id = $1`, [r7.withdrawal.id]), /fixed/);
  await assert.rejects(db!.raw(`DELETE FROM payout_events`, []), /append-only/);
  assert.deepEqual((await ledger.reconcile()).problems, [], 'the ledger still balances');
});
