/**
 * Payment settings from the Admin CMS and manual (bank / e-wallet) deposits, on a real PostgreSQL database.
 * Normal path plus the attacks: writes without an executed two-person request, a replayed old request, an on/off
 * request used to change a bank account, another customer's checkout, approve before the customer paid, one staff
 * voting twice, one staff giving both approvals, a made-up staff member, direct database edits, and the filters.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { LedgerRepo } from '../src/repo.ts';
import { MoneyService, type MoneyActor, type Controls } from '../src/service.ts';
import { ManualProvider, PaymentSettingsRepo, cleanAddress, cleanProvider, newProviderCode, staffDeposits, type ProviderInput } from '../src/manual.ts';
import { OnchainProvider, MAINNET_CONFIG } from '../src/onchain.ts';
import { testDb, newUser, type TestDb } from './db.ts';

const key = () => randomBytes(16).toString('hex');
const show = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));

const db: TestDb | null = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';

let on = true;
let paused = false;
const controls: Controls = { paused: () => paused, flag: () => false };
let manual: ManualProvider;
let svc: MoneyService;
let settings: PaymentSettingsRepo;
if (db) {
  settings = new PaymentSettingsRepo(db.query);
  manual = new ManualProvider({ query: db.query, enabled: () => on, secondApprovalAboveMinor: { USD: 100_000n }, cacheMs: 0 });
  svc = new MoneyService({ repo: new LedgerRepo(db.query), providers: [manual], controls });
}
const actorFor = async (): Promise<MoneyActor> => ({ user: await newUser(db!.raw), reauthOk: true, withdrawalLockedUntil: null });
const wallet = async (a: MoneyActor) => (await svc.accounts(a, [])).find((x) => x.kind === 'wallet')!;
const staffRow = async (role = 'finance') => String((await db!.raw(`INSERT INTO staff_users (email, name, roles, status) VALUES ($1, 'Staff', ARRAY[$2], 'active') RETURNING id`, [`s${key()}@helogen.test`, role]))[0]!.id);

/** A real request: asked by finance, approved by an admin, marked executed (the outcome is written by `done`). */
async function approved(payload: Record<string, unknown>): Promise<{ id: string; done: () => Promise<void> }> {
  const a = await staffRow('admin'), b = await staffRow('finance');
  const id = String((await db!.raw(`INSERT INTO approval_requests (kind, payload, reason, requested_by) VALUES ('payment_settings', $1::jsonb, 'test change', $2) RETURNING id`,
    [JSON.stringify(payload), b]))[0]!.id);
  await db!.raw(`INSERT INTO approval_votes (request_id, staff_id, vote) VALUES ($1, $2, 'approve')`, [id, a]);
  await db!.raw(`UPDATE approval_requests SET status = 'executed', decided_at = now() WHERE id = $1`, [id]);
  return { id, done: async () => { await db!.raw(`UPDATE approval_requests SET result = '{"ok":true}'::jsonb WHERE id = $1`, [id]); } };
}
const asPayload = (code: string, action: string, p: ProviderInput) => ({ action, code, ...p, minMinor: p.minMinor.toString(), maxMinor: p.maxMinor.toString() });
const bankForm = (over: Record<string, unknown> = {}) => ({
  kind: 'bank', name: 'City Bank', currencies: ['USD'], minMinor: '1000', maxMinor: '5000000', processingTime: 'Within 2 hours',
  details: { accountName: 'Helogen Ltd', accountNumber: '1234 5678 9012', bankName: 'City Bank PLC', swift: 'ciblbddh' }, ...over,
});
async function addProvider(over: Record<string, unknown> = {}): Promise<string> {
  const p = cleanProvider(bankForm(over));
  assert.equal(typeof p, 'object', String(p));
  const code = newProviderCode();
  const r = await approved(asPayload(code, 'add_provider', p as ProviderInput));
  await settings.saveProvider(code, p as ProviderInput, r.id);
  await r.done();
  await manual.refresh();
  return code;
}
async function startManual(a: MoneyActor, code: string, amount = '250') {
  const w = await wallet(a);
  const r = await svc.startDeposit(a, { accountId: w.id, amount, method: code, idempotencyKey: key() });
  assert.ok(r.ok, show(r));
  if (!r.ok) throw new Error('start');
  assert.match(String(r.redirectUrl), /^\/pay\/bank\/mn_[0-9a-f]{24}$/);
  return { w, deposit: r.deposit, ref: r.deposit.providerRef! };
}

test('input checks: addresses and provider forms', () => {
  assert.equal(cleanAddress(' 0xAbCdEf0123456789aBCDef0123456789abcdef01 '), '0xabcdef0123456789abcdef0123456789abcdef01');
  for (const bad of ['', '0x123', '0x' + '0'.repeat(40), '0x' + 'g'.repeat(40), 'abcdef0123456789abcdef0123456789abcdef0123', 42, null, '0x' + 'a'.repeat(40) + '​'])
    assert.equal(cleanAddress(bad), null, String(bad));
  const ok = cleanProvider(bankForm()) as ProviderInput;
  assert.equal(ok.details.swift, 'CIBLBDDH');
  assert.deepEqual(ok.currencies, ['USD']);
  assert.equal(ok.minMinor, 1000n);
  const bad: [Record<string, unknown>, RegExp][] = [
    [{ kind: 'card' }, /bank or e-wallet/],
    [{ name: '<script>' }, /name/],
    [{ details: { accountName: 'Helogen', accountNumber: '12' } }, /account or wallet number/],
    [{ details: { accountName: 'Helogen', accountNumber: '1234"; DROP' } }, /account or wallet number/],
    [{ details: { accountName: 'Helogen', accountNumber: '12345' } }, /bank name/],
    [{ details: { accountName: 'Helogen', accountNumber: '12345', bankName: 'X‮Y' } }, /special characters/],
    [{ details: { accountName: 'Helogen', accountNumber: '12345', bankName: 'City', swift: 'ab' } }, /SWIFT/],
    [{ currencies: ['BTC'] }, /currency/],
    [{ minMinor: '0' }, /minimum and maximum/],
    [{ minMinor: '900', maxMinor: '800' }, /minimum and maximum/],
    [{ maxMinor: '100000001' }, /minimum and maximum/],
    [{ minMinor: '-5' }, /minimum and maximum/],
    [{ processingTime: '' }, /how long/],
  ];
  for (const [over, re] of bad) { const r = cleanProvider(bankForm(over)); assert.equal(typeof r, 'string', show(over)); assert.match(r as string, re); }
  const ew = cleanProvider(bankForm({ kind: 'ewallet', details: { accountName: 'Helogen', accountNumber: '+880 1711-000000' } }));
  assert.equal(typeof ew, 'object', String(ew));
  assert.match(newProviderCode(), /^mn_[0-9a-f]{12}$/);
});

test('deposit address: only an executed two-person request may write it; no replay, no delete', { skip: skip() }, async () => {
  const addr = '0x' + 'ab'.repeat(20), other = '0x' + 'cd'.repeat(20);
  assert.equal(await settings.depositAddress(), null);
  // Attack: a direct write with no request, a pending request, a request for another address.
  const anyStaff = await staffRow('finance');
  const pending = String((await db!.raw(`INSERT INTO approval_requests (kind, payload, reason, requested_by) VALUES ('payment_settings', $1::jsonb, 'just asking', $2) RETURNING id`,
    [JSON.stringify({ action: 'set_address', address: addr }), anyStaff]))[0]!.id);
  await assert.rejects(settings.setDepositAddress(addr, pending), /two-person/);
  const r1 = await approved({ action: 'set_address', address: addr });
  await assert.rejects(settings.setDepositAddress(other, r1.id), /two-person/, 'approved address only');
  await settings.setDepositAddress(addr, r1.id);
  await r1.done();
  assert.equal((await settings.depositAddress())!.address, addr);
  // Attack: put the old address back later with the same (finished) request, or skip the check with a raw update.
  const r2 = await approved({ action: 'set_address', address: other });
  await settings.setDepositAddress(other, r2.id);
  await r2.done();
  await assert.rejects(settings.setDepositAddress(addr, r1.id), /two-person/, 'a finished request cannot be replayed');
  await assert.rejects(db!.raw(`UPDATE payment_settings SET value = $1`, [addr]), /two-person/);
  await assert.rejects(db!.raw(`DELETE FROM payment_settings`, []), /append|cannot|not allowed/i);
  await assert.rejects(db!.raw(`INSERT INTO approval_votes (request_id, staff_id, vote) SELECT id, requested_by, 'approve' FROM approval_requests WHERE id = $1`, [pending]), /only an active admin/);
  assert.equal((await settings.depositAddress())!.address, other);

  // MetaMask follows the address at once; no address means no MetaMask methods at all.
  let current: string | null = null;
  const oc = new OnchainProvider({ query: db!.query, config: MAINNET_CONFIG, companyAddress: () => current, secret: randomBytes(32).toString('hex'), enabled: () => true, production: false });
  assert.equal(oc.methods.length, 0, 'no address: no methods');
  current = (await settings.depositAddress())!.address;
  assert.ok(oc.methods.length > 0);
  current = 'not an address';
  assert.equal(oc.methods.length, 0, 'a bad address is never used');
});

test('providers: add and edit must match the approved request; on/off cannot change details', { skip: skip() }, async () => {
  const code = await addProvider();
  const row = (await settings.provider(code))!;
  assert.equal(row.details.accountNumber, '1234 5678 9012');
  assert.ok(manual.methods.some((m) => m.id === code && m.depositOnly));
  // Attack: an on/off request used to swap the account number (with the raw SQL a bug could run).
  const off = await approved({ action: 'disable_provider', code });
  await assert.rejects(db!.raw(`UPDATE payment_providers SET enabled = false, details = jsonb_set(details, '{accountNumber}', '"9999 0000"'), request_id = $2 WHERE code = $1`, [code, off.id]), /on or off/);
  await assert.rejects(db!.raw(`UPDATE payment_providers SET enabled = true, request_id = $2 WHERE code = $1`, [code, off.id]), /on or off/, 'a disable request cannot enable');
  assert.equal(await settings.setProviderEnabled(code, false, off.id), true);
  await off.done();
  await manual.refresh();
  assert.ok(!manual.methods.some((m) => m.id === code), 'switched off: gone from the list');
  // Attack: an edit request whose account number differs from what is written; a replayed add; an edit on another code.
  const changed = cleanProvider(bankForm({ details: { accountName: 'Helogen Ltd', accountNumber: '5555 6666', bankName: 'City Bank PLC' } })) as ProviderInput;
  const edit = await approved(asPayload(code, 'edit_provider', changed));
  await assert.rejects(db!.raw(`UPDATE payment_providers SET details = jsonb_set(details, '{accountNumber}', '"0000 1111"'), request_id = $2 WHERE code = $1`, [code, edit.id]), /approved request/);
  await assert.rejects(db!.raw(`UPDATE payment_providers SET max_minor = 100000000, request_id = $2 WHERE code = $1`, [code, edit.id]), /approved request/, 'every field is checked');
  await assert.rejects(settings.saveProvider(newProviderCode(), changed, edit.id), /two-person/, 'an edit request cannot add another code');
  await settings.saveProvider(code, changed, edit.id);
  await edit.done();
  const after = (await settings.provider(code))!;
  assert.equal(after.details.accountNumber, '5555 6666');
  assert.equal(after.enabled, false, 'editing keeps the on/off state');
  await assert.rejects(db!.raw(`UPDATE payment_providers SET request_id = $2 WHERE code = $1`, [code, edit.id]), /new two-person/);
  await assert.rejects(db!.raw(`DELETE FROM payment_providers WHERE code = $1`, [code]), /append|cannot|not allowed/i);
  await assert.rejects(db!.raw(`UPDATE payment_providers SET code = 'mn_zzzzzzzzzz' WHERE code = $1`, [code]), /cannot change/);
  assert.equal(await settings.provider('x; DROP TABLE users'), null);
});

test('manual deposit: pay, submit the transaction id, staff approve, ledger credited once', { skip: skip() }, async () => {
  const code = await addProvider();
  const a = await actorFor();
  const { w, deposit, ref } = await startManual(a, code, '250');
  const c = (await manual.checkout(ref))!;
  assert.equal(c.userId, a.user.id);
  assert.equal(c.details.accountNumber, '1234 5678 9012');
  assert.match(c.payCode, /^[A-HJ-NP-Z2-9]{8}$/);
  assert.equal(c.status, 'waiting');
  const staff = await staffRow();
  assert.deepEqual(await svc.reviewManualDeposit(staff, deposit.id, 'approve', null), { ok: true, result: 'closed' }, 'cannot approve before the customer says paid');
  assert.equal(await manual.submit(a.user.id, ref, '<img src=x>'), 'reference');
  assert.equal(await manual.submit(a.user.id, ref, 'TRX-2026-12-08/0042'), 'ok');
  assert.equal(await manual.submit(a.user.id, ref, 'TRX-again'), 'closed', 'only once');
  assert.equal(await svc.cancelDeposit(a, deposit.id).then((x) => x.ok), false, 'cannot cancel after saying paid');
  const r = await svc.reviewManualDeposit(staff, deposit.id, 'approve', null);
  assert.deepEqual(r, { ok: true, result: 'approved' });
  assert.equal((await svc.getDeposit(a, deposit.id))!.status, 'confirmed');
  assert.equal((await wallet(a)).balanceMinor, 25_000n);
  assert.equal(w.balanceMinor, 0n);
  // Repeats change nothing.
  const staff2 = await staffRow();
  assert.equal(await svc.reviewManualDeposit(staff2, deposit.id, 'approve', null).then((x) => x.ok), false, 'already confirmed');
  await svc.settle('manual', ref);
  assert.equal((await wallet(a)).balanceMinor, 25_000n, 'credited exactly once');
  // Edits to the provider later never change what the customer was told.
  assert.equal((await manual.checkout(ref))!.details.accountNumber, '1234 5678 9012');
});

test('attacks: other customer, double vote, one person approving twice, made-up staff, direct edits', { skip: skip() }, async () => {
  const code = await addProvider();
  const a = await actorFor(), b = await actorFor();
  const small = await startManual(a, code, '100');
  assert.equal(await manual.submit(b.user.id, small.ref, 'TRX-not-mine'), 'not_found', 'another customer cannot submit');
  assert.equal(await svc.cancelDeposit(b, small.deposit.id).then((x) => x.ok), false, 'another customer cannot cancel');
  assert.equal((await manual.checkout(small.ref))!.status, 'waiting');
  assert.equal(await manual.submit(a.user.id, 'mn_' + '0'.repeat(24), 'TRX-1'), 'not_found');
  assert.equal(await manual.checkout("mn_' OR 1=1 --"), null);

  // Above the limit (1,000.00 USD): an admin must approve; finance approvals alone are not enough.
  const big = await startManual(a, code, '1500');
  assert.equal(await manual.submit(a.user.id, big.ref, 'TRX-BIG-1'), 'ok');
  const s1 = await staffRow(), s2 = await staffRow('admin'), f2 = await staffRow();
  assert.equal(await svc.reviewManualDeposit('00000000-0000-4000-8000-000000000000', big.deposit.id, 'approve', null).then((x) => x.ok && x.result), 'not_found', 'made-up staff');
  assert.equal(await svc.reviewManualDeposit('not-a-uuid', big.deposit.id, 'approve', null).then((x) => x.ok && x.result), 'not_found');
  assert.deepEqual(await svc.reviewManualDeposit(s1, big.deposit.id, 'approve', null), { ok: true, result: 'waiting_admin' });
  assert.deepEqual(await svc.reviewManualDeposit(s1, big.deposit.id, 'approve', null), { ok: true, result: 'already' }, 'one person counts once');
  assert.deepEqual(await svc.reviewManualDeposit(f2, big.deposit.id, 'approve', null), { ok: true, result: 'waiting_admin' }, 'a second finance person is not an admin');
  assert.deepEqual(await svc.reviewManualDeposit(s1, big.deposit.id, 'reject', 'changed my mind'), { ok: true, result: 'already' }, 'cannot flip a vote');
  assert.equal((await wallet(a)).balanceMinor, 0n, 'nothing credited before the admin');
  // Attack: skip the admin with a direct update; rewrite the details; delete a vote.
  await assert.rejects(db!.raw(`UPDATE manual_payments SET status = 'succeeded' WHERE ref = $1`, [big.ref]), /approval/);
  await assert.rejects(db!.raw(`UPDATE manual_payments SET approvals_needed = 1 WHERE ref = $1`, [big.ref]), /fixed/);
  await assert.rejects(db!.raw(`UPDATE manual_payments SET details = jsonb_set(details, '{accountNumber}', '"666"') WHERE ref = $1`, [big.ref]), /fixed/);
  await assert.rejects(db!.raw(`DELETE FROM manual_payment_reviews WHERE ref = $1`, [big.ref]), /append|cannot|not allowed/i);
  await assert.rejects(db!.raw(`DELETE FROM manual_payments WHERE ref = $1`, [big.ref]), /append|cannot|not allowed/i);
  assert.deepEqual(await svc.reviewManualDeposit(s2, big.deposit.id, 'approve', null), { ok: true, result: 'approved' });
  assert.equal((await wallet(a)).balanceMinor, 150_000n);
  await assert.rejects(db!.raw(`UPDATE manual_payments SET status = 'failed' WHERE ref = $1`, [big.ref]), /not allowed|closed/);

  // Reject: closes it with the reason, nothing credited; the customer sees the reason.
  assert.equal(await manual.submit(a.user.id, small.ref, 'TRX-SMALL'), 'ok');
  assert.deepEqual(await svc.reviewManualDeposit(s1, small.deposit.id, 'reject', 'No money on the statement'), { ok: true, result: 'rejected' });
  const d = (await svc.getDeposit(a, small.deposit.id))!;
  assert.equal(d.status, 'failed');
  assert.equal((await manual.checkout(small.ref))!.failureReason, 'No money on the statement');
  assert.equal((await wallet(a)).balanceMinor, 150_000n);
  assert.equal(await svc.reviewManualDeposit(s2, small.deposit.id, 'approve', null).then((x) => x.ok), false, 'a rejected deposit cannot be approved');

  // Two staff approving at the same moment: credited once.
  const race = await startManual(a, code, '50');
  assert.equal(await manual.submit(a.user.id, race.ref, 'TRX-RACE'), 'ok');
  const s3 = await staffRow(), s4 = await staffRow();
  await Promise.all([svc.reviewManualDeposit(s3, race.deposit.id, 'approve', null), svc.reviewManualDeposit(s4, race.deposit.id, 'approve', null)]);
  assert.equal((await svc.getDeposit(a, race.deposit.id))!.status, 'confirmed');
  assert.equal((await wallet(a)).balanceMinor, 155_000n);
  const credits = await db!.raw(`SELECT count(*)::int AS n FROM postings p WHERE p.account_id = $1 AND p.amount = 5000`, [race.w.id]);
  assert.equal(credits[0]!.n, 1);
});

test('customer cancel, switched off, provider turned off, limits, payouts refused', { skip: skip() }, async () => {
  const code = await addProvider({ minMinor: '2000', maxMinor: '300000' });
  const a = await actorFor();
  const w = await wallet(a);
  const one = await startManual(a, code, '40');
  assert.equal((await svc.cancelDeposit(a, one.deposit.id)).ok, true);
  assert.equal((await manual.checkout(one.ref))!.status, 'cancelled');
  assert.equal(await manual.submit(a.user.id, one.ref, 'TRX-LATE'), 'closed', 'a cancelled checkout cannot be paid');
  for (const amount of ['10', '3000.01']) assert.equal((await svc.startDeposit(a, { accountId: w.id, amount, method: code, idempotencyKey: key() })).ok, false, amount);
  // Idempotent: the same key gives the same deposit and no second checkout.
  const k = key();
  const first = await svc.startDeposit(a, { accountId: w.id, amount: '30', method: code, idempotencyKey: k });
  const again = await svc.startDeposit(a, { accountId: w.id, amount: '30', method: code, idempotencyKey: k });
  assert.ok(first.ok && again.ok && first.deposit.id === again.deposit.id && again.redirectUrl === null);
  assert.equal((await db!.raw(`SELECT count(*)::int AS n FROM manual_payments WHERE deposit_id = $1`, [first.ok ? first.deposit.id : '']))[0]!.n, 1);
  // Switched off: no methods, no checkout.
  on = false;
  assert.equal(manual.methods.length, 0);
  assert.equal((await svc.startDeposit(a, { accountId: w.id, amount: '30', method: code, idempotencyKey: key() })).ok, false);
  await assert.rejects(manual.createCheckout({ depositId: first.ok ? first.deposit.id : '', amountMinor: 3000n, currency: 'USD', method: code }), /off/);
  on = true;
  // A provider switched off a moment ago (list still cached) is never used for a new checkout.
  const off = await approved({ action: 'disable_provider', code });
  await settings.setProviderEnabled(code, false, off.id);
  await off.done();
  await assert.rejects(manual.createCheckout({ depositId: '00000000-0000-4000-8000-000000000001', amountMinor: 3000n, currency: 'USD', method: code }), /not available/);
  await assert.rejects(manual.createPayout(), /deposit only/);
  paused = true;
  assert.equal((await svc.startDeposit(a, { accountId: w.id, amount: '30', method: code, idempotencyKey: key() })).ok, false, 'deposits paused');
  paused = false;
});

test('staff deposit list: filters are checked and cannot inject SQL', { skip: skip() }, async () => {
  const code = await addProvider();
  const a = await actorFor();
  const d1 = await startManual(a, code, '20');
  await manual.submit(a.user.id, d1.ref, 'TRX-FILTER');
  const email = String((await db!.raw(`SELECT email FROM users WHERE id = $1`, [a.user.id]))[0]!.email);
  const review = await staffDeposits(db!.query, { status: 'review', customer: email });
  assert.equal(review.length, 1);
  assert.equal(review[0]!.manual!.payerReference, 'TRX-FILTER');
  assert.equal(review[0]!.manual!.approvalsNeeded, 1);
  assert.equal((await staffDeposits(db!.query, { customer: a.user.id, method: 'manual' })).length, 1);
  assert.equal((await staffDeposits(db!.query, { customer: a.user.id, method: 'onchain' })).length, 0);
  assert.equal((await staffDeposits(db!.query, { customer: a.user.id, status: 'confirmed' })).length, 0);
  const today = new Date().toISOString().slice(0, 10);
  assert.equal((await staffDeposits(db!.query, { customer: a.user.id, from: today, to: today })).length, 1);
  assert.equal((await staffDeposits(db!.query, { customer: a.user.id, from: '2001-01-01', to: '2001-01-02' })).length, 0);
  // Junk filters are ignored, never passed to SQL; LIKE wildcards are matched literally.
  for (const f of [{ status: "pending' OR '1'='1" }, { method: 'x; DROP TABLE deposits' }, { from: '2026-13-45' }, { to: "'; --" }, { limit: 1e9 }, { limit: -5 }])
    assert.ok(Array.isArray(await staffDeposits(db!.query, f)), show(f));
  assert.equal((await staffDeposits(db!.query, { customer: '%%%' })).length, 0, 'wildcards are literal');
  assert.ok((await staffDeposits(db!.query, { limit: 1 })).length <= 1);
});
