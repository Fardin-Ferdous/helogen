/**
 * Money flows and attacks on a real PostgreSQL database.
 * Deposits (with verified webhooks), withdrawals (all safety rules), transfers, history, CSV,
 * database-level ledger rules, races, reconciliation.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { LedgerRepo } from '../src/repo.ts';
import { MoneyService, parseAmount, formatMinor, type MoneyActor, type Controls } from '../src/service.ts';
import { DemoPsp, signWebhook, type PaymentProvider } from '../src/psp.ts';
import { testDb, newUser, pool, type TestDb, ownWithdrawalLimits } from './db.ts';

const db: TestDb | null = await testDb();
let repo: LedgerRepo;
let psp: DemoPsp;
let svc: MoneyService;
const switches = new Set<string>();
const flags = new Set<string>();
const controls: Controls = { paused: (k) => switches.has(k), flag: (k) => flags.has(k) };
const SECRET = randomBytes(32).toString('hex');
const key = () => randomBytes(16).toString('hex');
const show = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));

// Created when the file loads, so each test knows whether PostgreSQL is there.
if (db) {
  repo = new LedgerRepo(db.query);
  psp = new DemoPsp(SECRET);
  svc = new MoneyService({ repo, providers: [psp], controls, approvalLimitMinor: { USD: 100_000n } });
}
after(async () => { await db?.close(); });

const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const actorFor = async (over: Partial<MoneyActor> = {}): Promise<MoneyActor> => ({ user: await newUser(db!.raw), reauthOk: true, withdrawalLockedUntil: null, ...over });
const wallet = async (a: MoneyActor) => (await svc.accounts(a, [])).find((x) => x.kind === 'wallet')!;
const send = async (hook: { body: string; headers: Record<string, string> } | null) =>
  hook ? svc.handleWebhook('demo', hook.body, { signature: hook.headers['x-demo-signature']!, timestamp: hook.headers['x-demo-timestamp']! }) : 'none';
async function deposit(a: MoneyActor, amount: string, method = 'demo_card') {
  const w = await wallet(a);
  const r = await svc.startDeposit(a, { accountId: w.id, amount, method, idempotencyKey: key() });
  assert.ok(r.ok, show(r));
  if (!r.ok) throw new Error('deposit');
  assert.equal(await send(psp.finishPayment(r.deposit.providerRef!, true)), 'ok');
  return { wallet: w, deposit: r.deposit };
}
const balance = async (a: MoneyActor) => (await wallet(a)).balanceMinor;

test('amounts: text to exact minor units, no floats', () => {
  assert.equal(parseAmount('100', 'USD'), 10_000n);
  assert.equal(parseAmount('100.5', 'USD'), 10_050n);
  assert.equal(parseAmount('1,000.05', 'USD'), 100_005n);
  assert.equal(parseAmount('0.01', 'USD'), 1n);
  assert.equal(parseAmount('5000', 'JPY'), 5000n);
  for (const bad of ['', '0', '-5', '1e5', '10.123', '0x10', 'NaN', '1.2.3', ' ', '1 000', '9999999999999']) assert.equal(parseAmount(bad, 'USD'), null, bad);
  assert.equal(parseAmount('10.5', 'JPY'), null);
  assert.equal(formatMinor(10_050n, 'USD'), '100.50');
  assert.equal(formatMinor(-7n, 'USD'), '-0.07');
});

test('the database itself refuses edits, deletes, unbalanced entries and overdrafts', { skip: skip() }, async () => {
  const a = await actorFor();
  await deposit(a, '50');
  await assert.rejects(db!.raw(`UPDATE postings SET amount = amount * 100 RETURNING id`, []), /append-only/);
  await assert.rejects(db!.raw(`DELETE FROM journal_entries RETURNING id`, []), /append-only/);
  await assert.rejects(db!.raw(`UPDATE deposits SET amount_minor = 999999 WHERE status = 'confirmed' RETURNING id`, []), /fixed/);
  await assert.rejects(db!.raw(`UPDATE deposits SET status = 'pending' WHERE status = 'confirmed' RETURNING id`, []), /cannot change/);
  const w = await wallet(a);
  await assert.rejects(db!.raw(
    `WITH e AS (INSERT INTO journal_entries (idempotency_key, kind, currency) VALUES ($1, 'transfer', 'USD') RETURNING id)
     INSERT INTO postings (entry_id, account_id, currency, amount) SELECT e.id, $2, 'USD', 100 FROM e RETURNING id`, [`evil-${key()}`, w.id]), /does not balance/);
  assert.equal(await balance(a), 5_000n, 'nothing changed');
});

test('migration 0015: statement checks, own hold account, fixed hold', { skip: skip() }, async () => {
  const a = await actorFor();
  const b = await actorFor();
  await deposit(a, '50');
  const w = await wallet(a);
  const evil = (sql: string, params: unknown[]) => db!.raw(sql, params);
  // An entry with no postings, a posting in another currency, one leg only, two legs that do not add up.
  await assert.rejects(evil(`INSERT INTO journal_entries (idempotency_key, kind, currency) VALUES ($1, 'transfer', 'USD') RETURNING id`, [`evil-${key()}`]), /no postings/);
  await assert.rejects(evil(
    `WITH e AS (INSERT INTO journal_entries (idempotency_key, kind, currency) VALUES ($1, 'transfer', 'EUR') RETURNING id)
     INSERT INTO postings (entry_id, account_id, currency, amount) SELECT e.id, x.a, 'EUR', x.m FROM e, (VALUES ($2::uuid, -100), ($2::uuid, 100)) x(a, m) RETURNING id`, [`evil-${key()}`, w.id]), /currency/);
  await assert.rejects(evil(
    `WITH e AS (INSERT INTO journal_entries (idempotency_key, kind, currency) VALUES ($1, 'transfer', 'USD') RETURNING id)
     INSERT INTO postings (entry_id, account_id, currency, amount) SELECT e.id, x.a, 'USD', x.m FROM e, (VALUES ($2::uuid, -100), ($2::uuid, 99)) x(a, m) RETURNING id`, [`evil-${key()}`, w.id]), /does not balance/);
  // Adding one extra leg to an existing, balanced entry is refused too.
  const old = (await db!.raw(`SELECT entry_id FROM postings WHERE account_id = $1 LIMIT 1`, [w.id]))[0]!.entry_id;
  await assert.rejects(evil(`INSERT INTO postings (entry_id, account_id, currency, amount) VALUES ($1, $2, 'USD', 100) RETURNING id`, [old, w.id]), /does not balance/);
  assert.equal(await balance(a), 5_000n, 'nothing changed');

  // Each customer's withdrawals are held in their own hold account; the hold account can never be swapped.
  await deposit(b, '50');
  const r1 = await svc.requestWithdrawal(a, { accountId: w.id, amount: '10', route: (await svc.withdrawalRoutes(a))[0]!.route, idempotencyKey: key() });
  const r2 = await svc.requestWithdrawal(b, { accountId: (await wallet(b)).id, amount: '10', route: (await svc.withdrawalRoutes(b))[0]!.route, idempotencyKey: key() });
  assert.ok(r1.ok && r2.ok, show([r1, r2]));
  if (!r1.ok || !r2.ok) return;
  assert.notEqual(r1.withdrawal.holdAccountId, r2.withdrawal.holdAccountId, 'one hold account per customer');
  const code = (await db!.raw(`SELECT code FROM ledger_accounts WHERE id = $1`, [r1.withdrawal.holdAccountId]))[0]!.code;
  assert.equal(code, `hold:USD:${a.user.id}`);
  await assert.rejects(evil(`UPDATE withdrawals SET hold_account_id = $2 WHERE id = $1 RETURNING id`, [r1.withdrawal.id, r2.withdrawal.holdAccountId]), /fixed/);
  await assert.rejects(evil(
    `INSERT INTO withdrawals (user_id, account_id, hold_account_id, amount_minor, currency, provider, method, route, approvals_needed, idempotency_key)
     VALUES ($1, $2, $2, 100, 'USD', 'demo', 'demo_card', 'x', 1, $3) RETURNING id`, [a.user.id, w.id, `evil-${key()}`]), /hold account/, 'a wallet is not a hold account');
  assert.deepEqual((await svc.reconcile()).problems, []);
});

test('deposit: checkout, verified webhook, money arrives once', { skip: skip() }, async () => {
  const a = await actorFor();
  const w = await wallet(a);
  const k = key();
  const r1 = await svc.startDeposit(a, { accountId: w.id, amount: '250.75', method: 'demo_card', idempotencyKey: k });
  const r2 = await svc.startDeposit(a, { accountId: w.id, amount: '250.75', method: 'demo_card', idempotencyKey: k });
  assert.ok(r1.ok && r2.ok);
  if (!r1.ok || !r2.ok) return;
  assert.equal(r1.deposit.id, r2.deposit.id, 'double click = one deposit');
  assert.equal(r2.redirectUrl, null, 'no second checkout');
  assert.equal(await balance(a), 0n, 'nothing until the provider confirms');
  const hook = psp.finishPayment(r1.deposit.providerRef!, true)!;
  assert.equal(await send(hook), 'ok');
  assert.equal(await send(hook), 'ignored', 'attack: replayed webhook');
  assert.equal(await balance(a), 25_075n);
  const d = (await svc.getDeposit(a, r1.deposit.id))!;
  assert.equal(d.status, 'confirmed');
  assert.equal(d.route, 'Test card •••• 4242');
});

test('attack: forged, old, tampered or lying webhooks never credit money', { skip: skip() }, async () => {
  const a = await actorFor();
  const w = await wallet(a);
  const r = await svc.startDeposit(a, { accountId: w.id, amount: '100', method: 'demo_card', idempotencyKey: key() });
  if (!r.ok) return assert.fail();
  const ref = r.deposit.providerRef!;
  const body = JSON.stringify({ eventId: `ev_${key()}`, type: 'payment.succeeded', ref });
  const now = Math.floor(Date.now() / 1000);
  assert.equal(await svc.handleWebhook('demo', body, { signature: signWebhook('x'.repeat(64), String(now), body), timestamp: String(now) }), 'rejected', 'wrong secret');
  assert.equal(await svc.handleWebhook('demo', body, { signature: signWebhook(SECRET, String(now - 600), body), timestamp: String(now - 600) }), 'rejected', '10 minutes old');
  const signed = signWebhook(SECRET, String(now), body);
  assert.equal(await svc.handleWebhook('demo', body.replace('payment.succeeded', 'payment.failed'), { signature: signed, timestamp: String(now) }), 'rejected', 'body changed after signing');
  assert.equal(await svc.handleWebhook('demo', body, { signature: null, timestamp: null }), 'rejected');
  assert.equal(await svc.handleWebhook('other', body, { signature: signed, timestamp: String(now) }), 'rejected', 'unknown provider');
  // Correctly signed, but the provider's API says the payment is still pending: no credit.
  assert.equal(await svc.handleWebhook('demo', body, { signature: signed, timestamp: String(now) }), 'ok');
  assert.equal(await balance(a), 0n);
  assert.equal((await svc.getDeposit(a, r.deposit.id))!.status, 'pending');
});

test('attack: provider reports a different amount than ordered → nothing credited', { skip: skip() }, async () => {
  const liar: PaymentProvider = {
    ...psp, id: 'demo', methods: psp.methods,
    createCheckout: (p) => psp.createCheckout(p),
    getPayment: async (ref) => ({ ...(await psp.getPayment(ref))!, status: 'succeeded', amountMinor: 1_000_000n }),
    createPayout: (p) => psp.createPayout(p), getPayout: (r) => psp.getPayout(r), verifyWebhook: (b, h, n) => psp.verifyWebhook(b, h, n),
  };
  const s2 = new MoneyService({ repo, providers: [liar], controls });
  const a = await actorFor();
  const w = (await s2.accounts(a, [])).find((x) => x.kind === 'wallet')!;
  const r = await s2.startDeposit(a, { accountId: w.id, amount: '10', method: 'demo_card', idempotencyKey: key() });
  if (!r.ok) return assert.fail();
  const hook = psp.webhook({ eventId: `ev_${key()}`, type: 'payment.succeeded', ref: r.deposit.providerRef! });
  await s2.handleWebhook('demo', hook.body, { signature: hook.headers['x-demo-signature'], timestamp: hook.headers['x-demo-timestamp'] });
  assert.equal(await balance(a), 0n);
});

test('deposit input checks and ownership', { skip: skip() }, async () => {
  const a = await actorFor(); const b = await actorFor();
  const wa = await wallet(a); await wallet(b);
  const start = (over: Record<string, unknown>) => svc.startDeposit(a, { accountId: wa.id, amount: '50', method: 'demo_card', idempotencyKey: key(), ...over });
  assert.equal((await start({ amount: '5' })).ok, false, 'below minimum');
  assert.equal((await start({ amount: '20000' })).ok, false, 'above card maximum');
  assert.equal((await start({ amount: '-50' })).ok, false);
  assert.equal((await start({ method: 'free_money' })).ok, false);
  assert.equal((await start({ idempotencyKey: 'short' })).ok, false);
  assert.equal((await svc.startDeposit(b, { accountId: wa.id, amount: '50', method: 'demo_card', idempotencyKey: key() })).ok, false, 'attack: deposit into someone else\'s account');
  switches.add('pause_deposits');
  assert.equal((await start({})).ok, false, 'emergency stop');
  switches.delete('pause_deposits');
});

test('withdrawal: every safety rule', { skip: skip() }, async () => {
  const a = await actorFor();
  const { wallet: w } = await deposit(a, '500');
  const route = 'Test card •••• 4242';
  const req = (actor: MoneyActor, over: Record<string, unknown> = {}) => svc.requestWithdrawal(actor, { accountId: w.id, amount: '100', route, idempotencyKey: key(), ...over });
  // The email rule applies only while staff keep money.require_verified_email on (owner 2026-12-13: off by default).
  flags.add('money.require_verified_email');
  assert.equal(((await req({ ...a, user: { ...a.user, emailVerifiedAt: null } })) as { code: string }).code, 'verify');
  flags.delete('money.require_verified_email');
  assert.notEqual(((await req({ ...a, user: { ...a.user, emailVerifiedAt: null }, reauthOk: false })) as { code: string }).code, 'verify', 'flag off: no email rule');
  assert.equal(((await req({ ...a, user: { ...a.user, emailVerifiedAt: null }, reauthOk: false })) as { code: string }).code, 'reauth', 'flag off: re-auth still required');
  assert.equal(((await req({ ...a, reauthOk: false })) as { code: string }).code, 'reauth');
  assert.equal(((await req({ ...a, withdrawalLockedUntil: new Date(Date.now() + 3600_000) })) as { code: string }).code, 'locked');
  assert.equal(((await req(a, { route: 'My own bank 9999' })) as { code: string }).code, 'route', 'attack: withdraw to a new, unknown destination');
  assert.equal(((await req(a, { amount: '600' })) as { code: string }).code, 'route_cap', 'card route capped at what came in');
  switches.add('pause_withdrawals');
  assert.equal(((await req(a)) as { code: string }).code, 'paused');
  switches.delete('pause_withdrawals');
  const b = await actorFor();
  assert.equal(((await req(b)) as { code: string }).code, 'account', 'attack: withdraw from someone else\'s account');
  assert.equal(await balance(a), 50_000n, 'nothing moved');
});

test('withdrawal: held at once, paid out, completed by verified webhook', { skip: skip() }, async () => {
  const a = await actorFor();
  const { wallet: w } = await deposit(a, '300');
  const r = await svc.requestWithdrawal(a, { accountId: w.id, amount: '120.50', route: 'Test card •••• 4242', idempotencyKey: key() });
  assert.ok(r.ok, show(r));
  if (!r.ok) return;
  assert.equal(r.withdrawal.status, 'sent', 'below the limit: approved and sent automatically');
  assert.equal(await balance(a), 17_950n, 'money leaves the balance at once (held)');
  assert.equal(((await svc.cancelWithdrawal(a, r.withdrawal.id)) as { ok: boolean }).ok, false, 'already sent: cannot cancel');
  assert.equal(await send(psp.finishPayout(r.withdrawal.providerRef!, true)), 'ok');
  assert.equal((await svc.getWithdrawal(a, r.withdrawal.id))!.status, 'completed');
  assert.equal(await balance(a), 17_950n);
  const rec = await svc.reconcile();
  assert.deepEqual(rec.problems, []);
});

test('withdrawal: failed payout gives the money back', { skip: skip() }, async () => {
  const a = await actorFor();
  const { wallet: w } = await deposit(a, '100', 'demo_bank');
  const r = await svc.requestWithdrawal(a, { accountId: w.id, amount: '40', route: 'Test bank •••• 0001', idempotencyKey: key() });
  if (!r.ok) return assert.fail(show(r));
  await send(psp.finishPayout(r.withdrawal.providerRef!, false));
  assert.equal((await svc.getWithdrawal(a, r.withdrawal.id))!.status, 'rejected');
  assert.equal(await balance(a), 10_000n);
});

test('withdrawal above the limit: an admin must approve (finance alone is not enough); customer cannot approve; cancel and reject release money', { skip: skip() }, async () => {
  const a = await actorFor();
  const { wallet: w } = await deposit(a, '5000', 'demo_bank');
  const big = async () => { const r = await svc.requestWithdrawal(a, { accountId: w.id, amount: '1500', route: 'Test bank •••• 0001', idempotencyKey: key() }); if (!r.ok) throw new Error(show(r)); return r.withdrawal; };
  const w1 = await big();
  assert.equal(w1.status, 'requested');
  assert.equal(w1.approvalsNeeded, 1);
  assert.equal(await svc.approveWithdrawal(a.user.id, w1.id).then((x) => x.ok), false, 'attack: customer approves own withdrawal');
  // Approvers must be real staff (Phase 6: the database checks it).
  const staffRow = async (role = 'finance') => String((await db!.raw(`INSERT INTO staff_users (email, name, roles, status) VALUES ($1, 'Staff', ARRAY[$2], 'active') RETURNING id`, [`f${key()}@helogen.test`, role]))[0]!.id);
  const staff1 = await staffRow(); const staff2 = await staffRow(); const admin = await staffRow('admin');
  assert.equal(await svc.approveWithdrawal(randomUUID(), w1.id).then((x) => x.ok), false, 'attack: a made-up approver');
  assert.deepEqual(await svc.approveWithdrawal(staff1, w1.id), { ok: true, approved: false });
  assert.deepEqual(await svc.approveWithdrawal(staff1, w1.id), { ok: true, approved: false }, 'same person twice counts once');
  assert.deepEqual(await svc.approveWithdrawal(staff2, w1.id), { ok: true, approved: false }, 'two finance people are still not an admin');
  await assert.rejects(db!.raw(`UPDATE withdrawals SET status = 'approved' WHERE id = $1`, [w1.id]), /admin's approval/, 'attack: release it in SQL without an admin');
  assert.deepEqual(await svc.approveWithdrawal(admin, w1.id), { ok: true, approved: true });
  assert.equal((await svc.getWithdrawal(a, w1.id))!.status, 'sent');

  const w2 = await big();
  assert.equal(await balance(a), 200_000n);
  assert.deepEqual(await svc.cancelWithdrawal(a, w2.id), { ok: true });
  assert.equal(await balance(a), 350_000n, 'cancel returns the held money');
  assert.equal((await svc.cancelWithdrawal(a, w2.id)).ok, false, 'cannot cancel twice');

  const w3 = await big();
  assert.deepEqual(await svc.rejectWithdrawal(staff1, w3.id, 'Documents needed'), { ok: true });
  assert.equal(await balance(a), 350_000n);
  const other = await actorFor();
  assert.equal((await svc.cancelWithdrawal(other, w1.id)).ok, false, 'attack: cancel someone else\'s withdrawal');
});

test('race: 40 withdrawals at once against money for 10 → exactly 10 succeed, balance never negative', { skip: skip() }, async () => {
  const a = await actorFor();
  await ownWithdrawalLimits(db!.query, a.user.id); // more than 5 withdrawals a day (Step 12): this test is about the balance
  const { wallet: w } = await deposit(a, '1000', 'demo_bank');
  const results = await pool(Array.from({ length: 40 }, () => () => svc.requestWithdrawal(a, { accountId: w.id, amount: '100', route: 'Test bank •••• 0001', idempotencyKey: key() })), 40);
  assert.equal(results.filter((r) => r.ok).length, 10);
  assert.equal(results.filter((r) => !r.ok && r.code === 'insufficient').length, 30);
  assert.equal(await balance(a), 0n);
});

test('race: the same withdrawal sent 20 times at once is done once', { skip: skip() }, async () => {
  const a = await actorFor();
  const { wallet: w } = await deposit(a, '1000', 'demo_bank');
  const k = key();
  const results = await pool(Array.from({ length: 20 }, () => () => svc.requestWithdrawal(a, { accountId: w.id, amount: '100', route: 'Test bank •••• 0001', idempotencyKey: k })), 20);
  assert.ok(results.every((r) => r.ok));
  assert.equal(new Set(results.map((r) => (r.ok ? r.withdrawal.id : ''))).size, 1);
  assert.equal(await balance(a), 90_000n);
});

test('transfers: own accounts only, same currency, enough money, idempotent', { skip: skip() }, async () => {
  const a = await actorFor(); const b = await actorFor();
  const tradingId = String((await db!.raw(`INSERT INTO trading_accounts (user_id, number, kind, type_id, platform, currency, leverage, trading_password_hash, server)
    VALUES ($1, $2, 'real', 'standard', 'mt5', 'USD', 500, 'scrypt$x', 'Helogen-Real') RETURNING id`, [a.user.id, String(10_000_000 + Math.floor(Math.random() * 30_000_000))]))[0]!.id);
  const tradingEur = String((await db!.raw(`INSERT INTO trading_accounts (user_id, number, kind, type_id, platform, currency, leverage, trading_password_hash, server)
    VALUES ($1, $2, 'real', 'standard', 'mt5', 'EUR', 500, 'scrypt$x', 'Helogen-Real') RETURNING id`, [a.user.id, String(10_000_000 + Math.floor(Math.random() * 30_000_000))]))[0]!.id);
  const info = (id: string, cur: string) => ({ id, number: '1', currency: cur, status: 'active' as const, nickname: '', typeName: 'Standard' });
  const accs = await svc.accounts(a, [info(tradingId, 'USD'), info(tradingEur, 'EUR')]);
  const w = accs.find((x) => x.kind === 'wallet')!; const t = accs.find((x) => x.tradingAccountId === tradingId)!; const te = accs.find((x) => x.tradingAccountId === tradingEur)!;
  await deposit(a, '200', 'demo_bank');
  const k = key();
  const r1 = await svc.transfer(a, { fromId: w.id, toId: t.id, amount: '75.25', idempotencyKey: k });
  const r2 = await svc.transfer(a, { fromId: w.id, toId: t.id, amount: '75.25', idempotencyKey: k });
  assert.ok(r1.ok && r2.ok && r1.transfer.id === r2.transfer.id, 'double click = one transfer');
  assert.equal(await repo.balanceOfTrading(tradingId), 7_525n);
  assert.equal(await balance(a), 12_475n);
  const code = async (p: Promise<{ ok: boolean; code?: string }>) => ((await p) as { code?: string }).code;
  assert.equal(await code(svc.transfer(a, { fromId: w.id, toId: te.id, amount: '1', idempotencyKey: key() })), 'currency');
  assert.equal(await code(svc.transfer(a, { fromId: w.id, toId: w.id, amount: '1', idempotencyKey: key() })), 'same');
  assert.equal(await code(svc.transfer(a, { fromId: w.id, toId: t.id, amount: '999', idempotencyKey: key() })), 'insufficient');
  const bw = await wallet(b);
  assert.equal(await code(svc.transfer(a, { fromId: w.id, toId: bw.id, amount: '1', idempotencyKey: key() })), 'account', 'attack: send to another client\'s account directly');
  assert.equal(await code(svc.transfer(b, { fromId: w.id, toId: bw.id, amount: '1', idempotencyKey: key() })), 'account', 'attack: take from another client\'s account');
  assert.equal(await code(svc.transfer(a, { fromId: w.id, toId: bw.id, amount: '1', idempotencyKey: key(), toClient: true })), 'not_enabled', 'feature flag off');
  assert.equal(await balance(b), 0n);
});

test('history, filters, CSV with formula-injection protection', { skip: skip() }, async () => {
  const a = await actorFor();
  const { wallet: w } = await deposit(a, '100', 'demo_bank');
  await svc.requestWithdrawal(a, { accountId: w.id, amount: '10', route: 'Test bank •••• 0001', idempotencyKey: key() });
  const all = await svc.history(a);
  assert.deepEqual(all.map((r) => r.type).sort(), ['deposit', 'withdrawal']);
  assert.equal((await svc.history(a, { type: 'deposit' })).length, 1);
  assert.equal((await svc.history(a, { from: new Date(Date.now() + 60_000) })).length, 0);
  const other = await actorFor();
  assert.equal((await svc.history(other)).length, 0, 'history is private');
  // Status groups (Transaction history pills): done / processing / rejected; junk status words are dropped, not run.
  assert.deepEqual((await svc.history(a, { statusIn: ['confirmed', 'completed'] })).map((r) => r.type), ['deposit']);
  assert.deepEqual((await svc.history(a, { statusNotIn: ['confirmed', 'completed', 'failed', 'rejected', 'cancelled'] })).map((r) => r.type), ['withdrawal']);
  assert.equal((await svc.history(a, { statusIn: ["x') OR 1=1 --"] })).length, 0, 'bad words are dropped and the filter fails closed');
  assert.equal((await svc.history(a, { none: true })).length, 0);
  assert.equal((await svc.history(other, { statusIn: ['confirmed'] })).length, 0, 'groups never cross users');
  const csv = await svc.historyCsv(a, {}, new Map([[w.id, '=HYPERLINK("http://evil")']]));
  assert.match(csv, /^Date \(UTC\),Type,Status,Amount/);
  assert.match(csv, /,100\.00,USD,/);
  assert.ok(csv.includes(`"'=HYPERLINK(""http://evil"")"`), 'formula neutralised');
});

test('reconciliation: clean ledger has no problems; a tampered balance is caught', { skip: skip() }, async () => {
  assert.deepEqual((await svc.reconcile()).problems, []);
  const a = await actorFor();
  const { wallet: w } = await deposit(a, '10');
  await db!.raw(`UPDATE ledger_balances SET balance = balance + 1 WHERE account_id = $1 RETURNING account_id`, [w.id]);
  const rec = await svc.reconcile();
  assert.equal(rec.ok, false);
  assert.ok(rec.problems.some((p) => p.includes('balance mismatch')), rec.problems.join('; '));
  await db!.raw(`UPDATE ledger_balances SET balance = balance - 1 WHERE account_id = $1 RETURNING account_id`, [w.id]);
  assert.deepEqual((await svc.reconcile()).problems, []);
});

test('race: card withdrawals sent at once never exceed what came in by card', { skip: skip() }, async () => {
  const a = await actorFor();
  const { wallet: w } = await deposit(a, '500');            // 500 by card
  await deposit(a, '5000', 'demo_bank');                    // plenty more by bank
  const results = await pool(Array.from({ length: 12 }, () => () => svc.requestWithdrawal(a, { accountId: w.id, amount: '100', route: 'Test card •••• 4242', idempotencyKey: key() })), 12);
  assert.equal(results.filter((r) => r.ok).length, 5, show(results.map((r) => (r.ok ? 'ok' : (r as { code: string }).code))));
  assert.ok(results.every((r) => r.ok || (r as { code: string }).code === 'route_cap'));
});

test('archived trading accounts take no deposits or transfers', { skip: skip() }, async () => {
  const a = await actorFor();
  const tid = String((await db!.raw(`INSERT INTO trading_accounts (user_id, number, kind, type_id, platform, currency, leverage, trading_password_hash, server)
    VALUES ($1, $2, 'real', 'standard', 'mt5', 'USD', 500, 'scrypt$x', 'Helogen-Real') RETURNING id`, [a.user.id, String(10_000_000 + Math.floor(Math.random() * 30_000_000))]))[0]!.id);
  const accs = await svc.accounts(a, [{ id: tid, number: '1', currency: 'USD', status: 'active', nickname: '', typeName: 'Standard' }]);
  const w = accs.find((x) => x.kind === 'wallet')!; const t = accs.find((x) => x.tradingAccountId === tid)!;
  await deposit(a, '100', 'demo_bank');
  await db!.raw(`UPDATE trading_accounts SET status = 'archived', archived_at = now() WHERE id = $1 RETURNING id`, [tid]);
  const code = async (p: Promise<{ ok: boolean }>) => ((await p) as { code?: string }).code;
  assert.equal(await code(svc.transfer(a, { fromId: w.id, toId: t.id, amount: '10', idempotencyKey: key() })), 'account');
  assert.equal(await code(svc.startDeposit(a, { accountId: t.id, amount: '10', method: 'demo_bank', idempotencyKey: key() })), 'account');
  assert.equal(await balance(a), 10_000n);
});

test('webhook: if applying fails once, the provider\'s retry still credits (exactly once)', { skip: skip() }, async () => {
  let failNext = true;
  const flaky = new Proxy(repo, { get(target, prop, recv) {
    const v = Reflect.get(target, prop, recv);
    if (prop === 'confirmDeposit') return async (...args: unknown[]) => { if (failNext) { failNext = false; throw new Error('database hiccup'); } return (v as (...x: unknown[]) => unknown).apply(target, args); };
    return typeof v === 'function' ? v.bind(target) : v;
  } });
  const svc2 = new MoneyService({ repo: flaky, providers: [psp], controls, approvalLimitMinor: { USD: 100_000n } });
  const a = await actorFor();
  const w = await wallet(a);
  const r = await svc2.startDeposit(a, { accountId: w.id, amount: '42', method: 'demo_bank', idempotencyKey: key() });
  assert.ok(r.ok);
  if (!r.ok) return;
  const hook = psp.finishPayment(r.deposit.providerRef!, true)!;
  const hdr = { signature: hook.headers['x-demo-signature']!, timestamp: hook.headers['x-demo-timestamp']! };
  await assert.rejects(svc2.handleWebhook('demo', hook.body, hdr), /hiccup/);
  assert.equal(await svc2.handleWebhook('demo', hook.body, hdr), 'ok', 'retry is not mistaken for a replay');
  assert.equal(await svc2.handleWebhook('demo', hook.body, hdr), 'ignored', 'third copy is a replay');
  assert.equal(await balance(a), 4_200n);
});
