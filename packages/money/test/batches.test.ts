/**
 * Offline payouts in batches (platform brief Step 15, migration 0039): held payouts that no provider tried are paid
 * by hand. Batch, file, paid with reference and proof, failed gives the money back; the database refuses shortcuts.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { FieldCipher } from '@helogen/identity';
import { LedgerRepo, MoneyService, DemoPsp, type MoneyActor, type Controls } from '../src/index.ts';
import { PayoutService, SandboxPayoutProvider, retryPayout } from '../src/payout.ts';
import { offlineReady, makeBatch, batches, batchPayouts, batchFile, markPaid, markFailed, payoutProof, BATCH_MESSAGES, type StoredProof } from '../src/batches.ts';
import { testDb, newUser } from './db.ts';

const db = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const key = () => randomBytes(16).toString('hex');
const show = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
const SECRET = randomBytes(32).toString('hex');
const open = { call: <T>(f: () => Promise<T>) => f() };

test('offline payouts: held, batched, file, paid with reference and proof, failed gives the money back; database guards', { skip: skip() }, async () => {
  const cipher = new FieldCipher({ k1: randomBytes(32).toString('base64') }, 'k1');
  const unseal = (s: string, u: string) => { try { return cipher.decrypt(s, `wd-dest:${u}`); } catch { return null; } };
  const ledger = new LedgerRepo(db!.query);
  const psp = new DemoPsp(SECRET);
  const controls: Controls = { paused: () => false, flag: () => false };
  // Bank withdrawals are offered; no bank payout provider is connected (the worker below has none).
  const money = new MoneyService({ repo: ledger, providers: [psp], controls, approvalLimitMinor: { USD: 100_000n },
    payouts: { channels: () => ['bank'], seal: (d, u) => cipher.encrypt(d, `wd-dest:${u}`) } });
  const worker = new PayoutService({ query: db!.query, ledger, providers: [], production: false, breaker: open, checkAfterMs: 0, unseal });
  // A bank provider that is down: it tries once, then holds (a provider tried it, so it can never go offline).
  const flaky = new PayoutService({ query: db!.query, ledger, providers: [new SandboxPayoutProvider('bank', { secret: SECRET, mode: () => 'down' })], production: false, breaker: open, maxAttempts: 1, unseal });
  const staff = async () => String((await db!.raw(`INSERT INTO staff_users (email, name, roles, status) VALUES ($1, 'Finance', '{finance}', 'active') RETURNING id`, [`ob-${key()}@helogen.local`]))[0]!.id);
  const s1 = await staff();
  const a: MoneyActor = { user: await newUser(db!.raw), reauthOk: true, withdrawalLockedUntil: null };
  const w = (await money.accounts(a, [])).find((x) => x.kind === 'wallet')!;
  const dep = await money.startDeposit(a, { accountId: w.id, amount: '3000', method: 'demo_bank', idempotencyKey: key() });
  assert.ok(dep.ok); if (!dep.ok) return;
  const h = psp.finishPayment(dep.deposit.providerRef!, true, Date.now(), '9988776655')!;
  assert.equal(await money.handleWebhook('demo', h.body, { signature: h.headers['x-demo-signature']!, timestamp: h.headers['x-demo-timestamp']! }), 'ok');
  const bal = async () => (await money.accounts(a, [])).find((x) => x.kind === 'wallet')!.balanceMinor;
  const route = (await money.withdrawalRoutes(a))[0]!.route;
  const ask = async (amount: string) => {
    const r = await money.requestWithdrawal(a, { accountId: w.id, amount, route, idempotencyKey: key(), destination: 'City Bank, Gulshan, 1234567890' });
    assert.ok(r.ok, show(r)); if (!r.ok) throw new Error('withdrawal');
    return r.withdrawal;
  };
  const payoutOf = async (wid: string) => (await db!.raw(`SELECT id, status, attempts, provider_tried, last_error FROM payouts WHERE withdrawal_id = $1`, [wid]))[0]!;

  // Tried by a provider first: held after one try, and never offline (not even after staff "Try again").
  const tried = await ask('50');
  assert.equal((await flaky.run()).held, 1);
  const tp = await payoutOf(tried.id);
  assert.equal(tp.status, 'held'); assert.equal(tp.provider_tried, true);
  assert.ok(await retryPayout(db!.query, String(tp.id), s1));
  assert.equal((await flaky.run()).held, 1, 'tried again and held again');

  // No provider: held at once for staff, untried.
  const w1 = await ask('100'); const w2 = await ask('200'); const w3 = await ask('300');
  const r = await worker.run();
  assert.equal(r.waiting, 3, show(r));
  const p1 = await payoutOf(w1.id);
  assert.equal(p1.status, 'held'); assert.equal(Number(p1.attempts), 0); assert.equal(p1.provider_tried, false);
  assert.match(String(p1.last_error), /Pay it by hand in a batch/);
  assert.deepEqual((await offlineReady(db!.query)).map((g) => [g.channel, g.currency, g.count, g.totalMinor]), [['bank', 'USD', 3, 60_000n]], 'the tried payout is not offered');
  assert.equal(await bal(), 300_000n - 65_000n);

  // Inputs: wrong channel, card, bad currency.
  for (const bad of [{ channel: 'card', currency: 'USD' }, { channel: 'cash', currency: 'USD' }, { channel: 'bank', currency: 'usd' }, { channel: 'bank', currency: 'EUR' }]) {
    assert.equal((await makeBatch(db!.query, { ...bad, staffId: s1 })).ok, false, show(bad));
  }
  const b = await makeBatch(db!.query, { channel: 'bank', currency: 'USD', staffId: s1 });
  assert.ok(b.ok, show(b)); if (!b.ok) return;
  assert.deepEqual(await makeBatch(db!.query, { channel: 'bank', currency: 'USD', staffId: s1 }), { ok: false, message: BATCH_MESSAGES.none });
  const list = await batches(db!.query);
  assert.deepEqual([list[0]!.count, list[0]!.totalMinor, list[0]!.open, list[0]!.status], [3, 60_000n, 3, 'open']);
  const inside = await batchPayouts(db!.query, b.id);
  assert.deepEqual(inside.map((p) => p.status), ['sent', 'sent', 'sent']);
  for (const wid of [w1.id, w2.id, w3.id]) assert.equal((await money.getWithdrawal(a, wid))!.status, 'sent');
  // The worker leaves offline payouts alone.
  assert.deepEqual(await worker.check(), { completed: 0, failed: 0, pending: 0 });
  assert.equal((await worker.run()).sent, 0);
  assert.equal(await retryPayout(db!.query, inside[0]!.id, s1), false, 'not held any more');
  // The money cannot be pulled back while staff may be paying it.
  await assert.rejects(ledger.releaseWithdrawal(w1.id, 'rejected', { reason: 'x' }), /already went out/);

  // The file: the full destination for this download only; counted, and written as events.
  const f = await batchFile(db!.query, b.id, s1, unseal);
  assert.ok(f); if (!f) return;
  const lines = f.csv.trim().split('\r\n');
  assert.equal(lines.length, 4);
  assert.match(lines[1]!, /,100\.00,USD,"City Bank, Gulshan, 1234567890",HG-/);
  assert.match(f.name, /^payout-batch-\d{4}-\d\d-\d\d-bank-USD-[0-9a-f]{8}\.csv$/);
  assert.equal((await batches(db!.query))[0]!.exportCount, 1);
  assert.equal(Number((await db!.raw(`SELECT count(*) AS n FROM payout_events WHERE kind = 'exported' AND staff_id = $1`, [s1]))[0]!.n), 3);
  assert.equal(await batchFile(db!.query, randomBytesUuid(), s1, unseal), null);

  // Paid: reference and proof needed; the ledger moves the money to the offline clearing account.
  const proof: StoredProof = { storageKey: randomBytes(32).toString('hex'), keySealed: cipher.encrypt(randomBytes(32).toString('base64'), 'payout-proof:x'), sha256: createHash('sha256').update('slip').digest('hex'), mime: 'application/pdf' };
  for (const ref of ['', 'ab', '<script>', 'x'.repeat(81), 42]) {
    assert.deepEqual(await markPaid(db!.query, ledger, { payoutId: inside[0]!.id, reference: ref, proof, staffId: s1 }), { ok: false, message: BATCH_MESSAGES.reference });
  }
  assert.equal((await markPaid(db!.query, ledger, { payoutId: inside[0]!.id, batchId: b.id, reference: 'TRX-1', proof, staffId: s1 })).ok, false, 'one target only');
  assert.deepEqual(await markPaid(db!.query, ledger, { payoutId: inside[0]!.id, reference: 'CBL/2026/0001', proof, staffId: s1 }), { ok: true, paid: 1 });
  assert.deepEqual(await markPaid(db!.query, ledger, { payoutId: inside[0]!.id, reference: 'CBL/2026/0001', proof, staffId: s1 }), { ok: false, message: BATCH_MESSAGES.notOpen });
  assert.equal((await money.getWithdrawal(a, w1.id))!.status, 'completed');
  const clearing = async () => BigInt(String((await db!.raw(`SELECT b.balance FROM ledger_accounts a JOIN ledger_balances b ON b.account_id = a.id WHERE a.code = 'psp:offline:USD'`, []))[0]?.balance ?? 0));
  assert.equal(await clearing(), 10_000n);

  // Failed: the withdrawal is rejected and the money goes back to the customer.
  assert.deepEqual(await markFailed(db!.query, ledger, { payoutId: inside[1]!.id, reason: 'x', staffId: s1 }), { ok: false, message: BATCH_MESSAGES.reason });
  assert.deepEqual(await markFailed(db!.query, ledger, { payoutId: inside[1]!.id, reason: 'Account closed at the bank', staffId: s1 }), { ok: true, failed: 1 });
  assert.equal((await money.getWithdrawal(a, w2.id))!.status, 'rejected');
  assert.equal(await bal(), 300_000n - 65_000n + 20_000n);

  // The database: no shortcuts to paid; contents fixed; nothing deleted; no second batch for a payout.
  const p3 = inside[2]!.id;
  await assert.rejects(db!.raw(`UPDATE payouts SET status = 'completed', done_at = now() WHERE id = $1`, [p3]), /staff finish/);
  await assert.rejects(db!.raw(`UPDATE payouts SET status = 'completed', done_at = now(), done_by = $2 WHERE id = $1`, [p3, s1]), /payouts_offline_paid/);
  await assert.rejects(db!.raw(`UPDATE payouts SET paid_reference = 'SNEAKY-1', done_by = $2 WHERE id = $1`, [p3, s1]), /written once/);
  await assert.rejects(db!.raw(`UPDATE payouts SET status = 'queued' WHERE id = $1`, [p3]), /staff finish|cannot change|not sent again/);
  await assert.rejects(db!.raw(`UPDATE payouts SET batch_id = NULL WHERE id = $1`, [p3]), /stays in its batch/);
  await assert.rejects(db!.raw(`UPDATE payouts SET paid_reference = 'CHANGED-1' WHERE id = $1`, [inside[0]!.id]), /finished payout|written once/);
  await assert.rejects(db!.raw(`UPDATE payout_batches SET payout_count = 5 WHERE id = $1`, [b.id]), /contents are fixed/);
  await assert.rejects(db!.raw(`UPDATE payout_batches SET status = 'closed', closed_at = now() WHERE id = $1`, [b.id]), /all its payouts are finished/);
  await assert.rejects(db!.raw(`DELETE FROM payout_batches WHERE id = $1`, [b.id]), /append-only/);
  await assert.rejects(db!.raw(`UPDATE payouts SET status = 'sent', provider = 'offline', provider_ref = 'offline:' || id::text, sent_at = now(), batch_id = $2 WHERE id = $1`, [String(tp.id), b.id]),
    /only a held payout no provider tried/);
  await assert.rejects(db!.raw(`INSERT INTO payout_batches (channel, currency, payout_count, total_minor, created_by) VALUES ('bank', 'USD', 1, 100, $1)`, [s1]), /count and total/);
  await assert.rejects(db!.raw(`INSERT INTO payout_batches (channel, currency, payout_count, total_minor, created_by) VALUES ('card', 'USD', 1, 100, $1)`, [s1]), /check/);

  // The rest of the batch paid at once; the batch closes by itself.
  assert.deepEqual(await markPaid(db!.query, ledger, { batchId: b.id, reference: 'CBL BULK 77', proof, staffId: s1 }), { ok: true, paid: 1 });
  assert.equal((await money.getWithdrawal(a, w3.id))!.status, 'completed');
  assert.equal(await clearing(), 40_000n);
  const done = (await batches(db!.query))[0]!;
  assert.deepEqual([done.status, done.paid, done.failed, done.open], ['closed', 2, 1, 0]);
  assert.ok(done.closedAt);
  await assert.rejects(db!.raw(`UPDATE payout_batches SET status = 'open', closed_at = NULL WHERE id = $1`, [b.id]), /stays closed/);
  assert.equal((await markFailed(db!.query, ledger, { batchId: b.id, reason: 'too late now', staffId: s1 })).ok, false);

  // Proof: opened for staff with an event; none for a payout without one.
  const pr = await payoutProof(db!.query, inside[0]!.id, s1);
  assert.equal(pr?.sha256, proof.sha256);
  assert.equal(await payoutProof(db!.query, inside[1]!.id, s1), null);
  assert.equal(Number((await db!.raw(`SELECT count(*) AS n FROM payout_events WHERE kind = 'proof_viewed'`, []))[0]!.n), 1);
  assert.deepEqual((await ledger.reconcile()).problems, []);
});

function randomBytesUuid() {
  const h = randomBytes(16).toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20)}`;
}
