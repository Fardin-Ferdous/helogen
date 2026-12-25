/**
 * Withdrawals history for staff (platform brief Step 16): filters checked and passed as parameters, search, pages by
 * cursor, totals, and a CSV that can never run formulas and never holds a destination.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { LedgerRepo, MoneyService, DemoPsp, type MoneyActor, type Controls } from '../src/index.ts';
import { cleanFilter, filterParams, withdrawalHistory, withdrawalHistoryCsv } from '../src/history.ts';
import { testDb, newUser } from './db.ts';

const db = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const key = () => randomBytes(16).toString('hex');
const show = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));

test('filters: only valid values are kept; hostile input is ignored', () => {
  const f = cleanFilter({ q: "x' OR 1=1 --", status: 'completed', channel: 'bkash', currency: 'USD', from: '2026-12-01', to: '2026-02-30', min: '10.5', max: '1e9', before: 'nope' });
  assert.equal(f.q, "x' OR 1=1 --", 'kept as text: it only ever reaches the SQL as a parameter');
  assert.deepEqual([f.status, f.channel, f.currency, f.from, f.to, f.min, f.max, f.before], ['completed', 'bkash', 'USD', '2026-12-01', null, 1050n, null, null]);
  const bad = cleanFilter({ q: ['ab'], status: 'deleted', channel: 'cash', currency: 'usd', from: '2026/12/01', min: '-5', before: '2026-12-01T00:00:00.000Z_not-a-uuid' });
  assert.deepEqual([bad.q, bad.status, bad.channel, bad.currency, bad.from, bad.min, bad.before], [null, null, null, null, null, null, null]);
  assert.equal(cleanFilter({ q: 'tab\there' }).q, null, 'control characters refused');
  assert.equal(filterParams(f, { page: '2' }), 'q=x%27+OR+1%3D1+--&status=completed&channel=bkash&currency=USD&from=2026-12-01&min=10.50&page=2');
});

test('history on PostgreSQL: search, filters, pages, totals, CSV', { skip: skip() }, async () => {
  const ledger = new LedgerRepo(db!.query);
  const psp = new DemoPsp(randomBytes(32).toString('hex'));
  const controls: Controls = { paused: () => false, flag: () => false };
  const money = new MoneyService({ repo: ledger, providers: [psp], controls, approvalLimitMinor: { USD: 100_000n } });
  const actor = async () => {
    const a: MoneyActor = { user: await newUser(db!.raw), reauthOk: true, withdrawalLockedUntil: null };
    const w = (await money.accounts(a, [])).find((x) => x.kind === 'wallet')!;
    const dep = await money.startDeposit(a, { accountId: w.id, amount: '20000', method: 'demo_bank', idempotencyKey: key() });
    assert.ok(dep.ok); if (!dep.ok) throw new Error('deposit');
    const h = psp.finishPayment(dep.deposit.providerRef!, true)!;
    assert.equal(await money.handleWebhook('demo', h.body, { signature: h.headers['x-demo-signature']!, timestamp: h.headers['x-demo-timestamp']! }), 'ok');
    const route = (await money.withdrawalRoutes(a))[0]!.route;
    const ask = async (amount: string) => { const r = await money.requestWithdrawal(a, { accountId: w.id, amount, route, idempotencyKey: key() }); assert.ok(r.ok, show(r)); if (!r.ok) throw new Error('w'); return r.withdrawal; };
    return { a, ask };
  };
  const one = await actor();
  const two = await actor();
  const small = await one.ask('10'); // sent at once (under the approval limit)
  const big = await one.ask('2000'); // waits for approval
  const other = await two.ask('15');
  assert.ok((await money.rejectWithdrawal('x', big.id, '=HYPERLINK("http://evil")')).ok);
  await db!.raw(`UPDATE users SET email = $2 WHERE id = $1`, [one.a.user.id, `hist.${key().slice(0, 6)}@example.com`]);
  const email = String((await db!.raw(`SELECT email FROM users WHERE id = $1`, [one.a.user.id]))[0]!.email);
  const ids = (r: { rows: { id: string }[] }) => r.rows.map((x) => x.id).sort();

  assert.deepEqual(ids(await withdrawalHistory(db!.query, cleanFilter({ q: one.a.user.id }))), [small.id, big.id].sort(), 'customer id');
  assert.deepEqual(ids(await withdrawalHistory(db!.query, cleanFilter({ q: email.toUpperCase() }))), [small.id, big.id].sort(), 'email, any case');
  assert.deepEqual(ids(await withdrawalHistory(db!.query, cleanFilter({ q: other.id.slice(0, 8) }))), [other.id], 'first 8 of the id');
  assert.deepEqual(ids(await withdrawalHistory(db!.query, cleanFilter({ q: small.providerRef! }))), [small.id], 'provider reference');
  assert.deepEqual(ids(await withdrawalHistory(db!.query, cleanFilter({ q: "x' OR '1'='1" }))), [], 'injection finds nothing');
  assert.deepEqual(ids(await withdrawalHistory(db!.query, cleanFilter({ q: one.a.user.id, status: 'rejected' }))), [big.id]);
  assert.deepEqual(ids(await withdrawalHistory(db!.query, cleanFilter({ q: one.a.user.id, min: '100' }))), [big.id]);
  assert.deepEqual(ids(await withdrawalHistory(db!.query, cleanFilter({ q: one.a.user.id, max: '10' }))), [small.id]);
  assert.deepEqual(ids(await withdrawalHistory(db!.query, cleanFilter({ q: one.a.user.id, channel: 'none' }))), [small.id, big.id].sort());
  assert.deepEqual(ids(await withdrawalHistory(db!.query, cleanFilter({ q: one.a.user.id, channel: 'bank' }))), []);
  const today = new Date().toISOString().slice(0, 10);
  assert.equal((await withdrawalHistory(db!.query, cleanFilter({ q: one.a.user.id, from: today, to: today }))).rows.length, 2);
  assert.equal((await withdrawalHistory(db!.query, cleanFilter({ q: one.a.user.id, to: '2000-01-01' }))).rows.length, 0);

  // Pages by cursor: newest first, no row twice, none missed.
  const all = (await withdrawalHistory(db!.query, cleanFilter({}), 200)).rows.map((r) => r.id);
  const seen: string[] = [];
  let before: string | null = null;
  for (let i = 0; i < 10; i++) {
    const page: Awaited<ReturnType<typeof withdrawalHistory>> = await withdrawalHistory(db!.query, cleanFilter({ before: before ?? undefined }), 1);
    seen.push(...page.rows.map((r) => r.id));
    if (!page.next) break;
    before = page.next;
  }
  assert.deepEqual(seen, all);
  const t = await withdrawalHistory(db!.query, cleanFilter({ q: one.a.user.id }));
  assert.deepEqual(t.totals.map((x) => [x.currency, x.count, x.amountMinor]), [['USD', 2, 201_000n]]);

  // CSV: formula-safe, no destinations, one line per withdrawal.
  const c = await withdrawalHistoryCsv(db!.query, cleanFilter({ q: one.a.user.id }));
  assert.equal(c.rows, 2); assert.equal(c.truncated, false);
  const lines = c.csv.trim().split('\r\n');
  assert.equal(lines.length, 3);
  assert.ok(lines.some((l) => l.includes(`"'=HYPERLINK(""http://evil"")"`)), lines.join('\n'));
  assert.ok(!c.csv.includes('destination_sealed'));
});
