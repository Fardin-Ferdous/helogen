/**
 * Deposit and withdrawal report (Step 25): filters checked; rows, summaries, CSV and Excel match the database; no
 * customer details beyond the id; text from the database cannot become a formula.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { LedgerRepo } from '../../money/src/repo.ts';
import { testDb, newUser, type TestDb } from '../../money/test/db.ts';
import { cleanMoneyFilter, moneyReport, moneyCsv, moneyXlsx, amountText } from '../src/money-report.ts';
import { unzip } from './unzip.ts';

const db: TestDb | null = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const key = () => randomBytes(8).toString('hex');

test('filters', () => {
  const now = new Date('2026-12-12T10:00:00Z');
  assert.deepEqual(cleanMoneyFilter({}, now), { from: '2026-11-13', to: '2026-12-12', days: 30, kind: 'deposits', status: null, currency: null, method: null });
  const w = cleanMoneyFilter({ kind: 'withdrawals', status: 'completed', currency: 'usd', method: 'bkash' }, now);
  assert.deepEqual([w.kind, w.status, w.currency, w.method], ['withdrawals', 'completed', 'USD', 'bkash']);
  assert.equal(cleanMoneyFilter({ kind: 'deposits', status: 'completed' }, now).status, null, 'a withdrawal status on deposits is dropped');
  const bad = cleanMoneyFilter({ kind: 'ledger', status: "x' OR 1=1", currency: 'US', method: 'A;B', from: ['2026-12-01', 'x'] }, now);
  assert.deepEqual([bad.kind, bad.status, bad.currency, bad.method, bad.from], ['deposits', null, null, null, '2026-12-01']);
  assert.equal(amountText(-1234n, 'USD'), '-12.34');
  assert.equal(amountText(5n, 'USD'), '0.05');
  assert.equal(amountText(1500n, 'JPY'), '1500');
});

test('report on PostgreSQL', { skip: skip() }, async () => {
  const today = new Date().toISOString().slice(0, 10);
  const l = new LedgerRepo(db!.query);
  await l.ensureClearing('demo', 'USD');
  const a = await newUser(db!.raw);
  const w = await l.ensureWallet(a.id, 'USD');
  const dep = async (minor: bigint, method: string, confirm: boolean, route: string) => {
    const d = await l.createDeposit({ userId: a.id, accountId: w, amountMinor: minor, currency: 'USD', provider: 'demo', method, idempotencyKey: key() + key() });
    assert.ok(typeof d === 'object');
    if (confirm) {
      const ref = `ref_${key()}`;
      assert.ok(await l.depositPending(d.id, ref));
      assert.ok(await l.confirmDeposit(d.id, { amountMinor: minor, currency: 'USD', providerRef: ref, route, payerHash: randomBytes(32).toString('hex') }));
    }
    return d.id;
  };
  await dep(10_000n, 'demo_card', true, '=cmd|calc');
  await dep(2_500n, 'demo_bank', true, 'Bank');
  await dep(700n, 'demo_card', false, '');
  await l.ensureHold('USD', a.id);
  const fee = await l.withdrawalFee(null, 'USD', 2_000n);
  const wd = await l.requestWithdrawal({ userId: a.id, accountId: w, amountMinor: 2_000n, currency: 'USD', provider: 'demo', method: 'demo_bank', route: 'Bank', approvalsNeeded: 1,
    idempotencyKey: key(), capToDeposits: true, limits: { kycLevel: 'full', usdMinor: 2_000n, rateMicroUsd: 10_000n }, fee });
  assert.ok(typeof wd === 'object', String(wd));

  const f = cleanMoneyFilter({ from: today, to: today, currency: 'USD' });
  const r = await moneyReport(db!.query, f);
  const mine = r.rows.filter((x) => x.userId === a.id);
  assert.equal(mine.length, 3);
  assert.ok(mine.every((x) => x.feeMinor === 0n));
  const confirmed = r.byStatus.find((s) => s.status === 'confirmed')!;
  assert.ok(confirmed.count >= 2 && confirmed.amountMinor >= 12_500n);
  assert.ok(r.byStatus.some((s) => s.status === 'created' || s.status === 'pending'));
  assert.ok(r.byMethod.every((m) => m.count > 0), 'methods count only confirmed deposits');
  const card = r.byMethod.find((m) => m.method === 'demo_card')!;
  assert.ok(card.amountMinor >= 10_000n);
  assert.equal(r.total, r.byStatus.reduce((s, x) => s + x.count, 0));
  const day = r.byDay.find((x) => x.day === today && x.currency === 'USD')!;
  assert.equal(day.amountMinor, confirmed.amountMinor, 'one day: the day line is all confirmed');
  assert.equal(day.count, confirmed.count);
  const only = await moneyReport(db!.query, { ...f, status: 'confirmed', method: 'demo_bank' });
  assert.ok(only.rows.every((x) => x.status === 'confirmed' && x.method === 'demo_bank'));
  assert.deepEqual((await moneyReport(db!.query, cleanMoneyFilter({ from: '2025-01-01', to: '2025-01-02' }))).rows, []);

  const wr = await moneyReport(db!.query, cleanMoneyFilter({ kind: 'withdrawals', from: today, to: today }));
  const mw = wr.rows.find((x) => x.userId === a.id)!;
  assert.equal(mw.status, 'requested');
  assert.equal(mw.amountMinor, 2_000n);
  assert.equal(mw.doneAt, null);

  // CSV: header, my rows, formula-safe route; no email anywhere.
  const csv = await moneyCsv(db!.query, f);
  const lines = csv.body.replace(/^\uFEFF/, '').trim().split('\r\n');
  assert.equal(lines[0], 'id,customer_id,created_utc,done_utc,status,provider,method,route,provider_ref,currency,amount');
  assert.equal(csv.rows, lines.length - 1);
  assert.ok(lines.some((x) => x.includes(a.id) && x.includes(",'=cmd|calc,") && x.endsWith(',USD,100.00')), csv.body);
  assert.ok(!csv.body.includes('@'), 'no emails');
  const wcsv = await moneyCsv(db!.query, cleanMoneyFilter({ kind: 'withdrawals', from: today, to: today }));
  assert.ok(wcsv.body.split('\r\n')[0]!.endsWith(',amount,fee'));

  // Excel: four sheets; the amount is a number; the route stays text.
  const x = await moneyXlsx(db!.query, f);
  const files = unzip(x.body);
  const wb = files.get('xl/workbook.xml')!;
  for (const n of ['Deposits', 'By status', 'By method', 'About']) assert.ok(wb.includes(`name="${n}"`), n);
  const s1 = files.get('xl/worksheets/sheet1.xml')!;
  assert.ok(!s1.includes('<f>'));
  assert.ok(s1.includes('<t xml:space="preserve">=cmd|calc</t>'));
  assert.ok(/<c r="K\d+"><v>100<\/v><\/c>/.test(s1), 'amount as a number');
  assert.equal(x.rows, csv.rows);
  assert.ok(files.get('xl/worksheets/sheet4.xml')!.includes(today));
});
