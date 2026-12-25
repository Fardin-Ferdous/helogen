/**
 * Reconciliation and regulator reports (Step 27): input checked; each kind's numbers; the stored file is exactly what
 * was made, its SHA-256 is checked by the database, and nobody can change or delete it.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { LedgerRepo } from '../../money/src/repo.ts';
import { testDb, newUser, type TestDb } from '../../money/test/db.ts';
import { cleanRegulatory, generateRegulatory, listRegulatory, regulatoryFile, buildTable } from '../src/regulatory.ts';
import { unzip } from './unzip.ts';

const db: TestDb | null = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const key = () => randomBytes(8).toString('hex');
const raw = (sql: string, p: unknown[] = []) => db!.raw(sql, p);

test('input', () => {
  const now = new Date('2026-12-12T10:00:00Z');
  assert.deepEqual(cleanRegulatory({ kind: 'aml_summary' }, now), { from: '2026-11-13', to: '2026-12-12', days: 30, kind: 'aml_summary', format: 'csv', threshold: '10000' });
  assert.equal(cleanRegulatory({ kind: 'ledger' }, now), null);
  assert.equal(cleanRegulatory({ kind: 'large_transactions', threshold: '-5' }, now), null);
  assert.equal(cleanRegulatory({ kind: 'large_transactions', threshold: '0' }, now), null);
  assert.equal(cleanRegulatory({ kind: 'large_transactions', threshold: "1; DROP TABLE users" }, now), null);
  assert.equal(cleanRegulatory({ kind: 'large_transactions', threshold: '5,000.50', format: 'xlsx' }, now)!.threshold, '5000.50');
  assert.equal(cleanRegulatory({ kind: ['client_funds'], format: 'pdf' }, now)!.format, 'csv');
});

test('reports on PostgreSQL', { skip: skip() }, async () => {
  const today = new Date().toISOString().slice(0, 10);
  const staff = String((await raw(`INSERT INTO staff_users (email, name, roles, status) VALUES ($1, 'Finance One', ARRAY['finance'], 'active') RETURNING id`, [`f${key()}@helogen.local`]))[0]!.id);
  const l = new LedgerRepo(db!.query);
  await l.ensureClearing('demo', 'USD');
  const a = await newUser(db!.raw);
  const w = await l.ensureWallet(a.id, 'USD');
  const dep = async (minor: bigint) => {
    const d = await l.createDeposit({ userId: a.id, accountId: w, amountMinor: minor, currency: 'USD', provider: 'demo', method: 'demo_bank', idempotencyKey: key() + key() });
    assert.ok(typeof d === 'object');
    const ref = `ref_${key()}`;
    assert.ok(await l.depositPending(d.id, ref));
    assert.ok(await l.confirmDeposit(d.id, { amountMinor: minor, currency: 'USD', providerRef: ref, route: 'Bank', payerHash: randomBytes(32).toString('hex') }));
    return d.id;
  };
  const big = await dep(1_500_000n); // 15,000.00
  await dep(50_000n); // 500.00
  await l.ensureHold('USD', a.id);
  const fee = await l.withdrawalFee(null, 'USD', 20_000n);
  const wd = await l.requestWithdrawal({ userId: a.id, accountId: w, amountMinor: 20_000n, currency: 'USD', provider: 'demo', method: 'demo_bank', route: 'Bank', approvalsNeeded: 1,
    idempotencyKey: key(), capToDeposits: true, limits: { kycLevel: 'full', usdMinor: 20_000n, rateMicroUsd: 10_000n }, fee });
  assert.ok(typeof wd === 'object', String(wd));
  await raw(`INSERT INTO aml_cases (user_id, rule, severity) VALUES ($1, 'large_deposit', 'review')`, [a.id]);
  await raw(`INSERT INTO aml_cases (user_id, rule, severity, status, closed_at, closed_by, close_note) VALUES ($1, 'structuring', 'review', 'closed', now(), $2, 'checked')`, [a.id, staff]);
  const reconcile = () => l.reconcile();
  const f = (kind: string, extra: Record<string, unknown> = {}) => cleanRegulatory({ kind, from: today, to: today, ...extra })!;

  // Reconciliation: the real checks pass; a found problem is counted and listed.
  const rec = await buildTable(db!.query, f('reconciliation'), reconcile);
  assert.equal(rec.problems, 0, JSON.stringify(rec.rows.slice(0, 3)));
  assert.deepEqual(rec.rows[0], ['result', 'all checks pass', '0', '']);
  assert.ok(rec.rows.some((r) => r[0] === 'customer_funds_now' && r[1] === 'USD'));
  const bad = await generateRegulatory(db!.query, f('reconciliation'), staff, async () => ({ problems: ['entry 7 does not balance (1)'], totals: {} }));
  assert.equal(bad.problems, 1);

  // Client funds at the end of today: 15,500.00 in, 200.00 moved to the hold; owed stays 15,500.00.
  const cf = await buildTable(db!.query, f('client_funds'), reconcile);
  const usd = cf.rows.find((r) => r[1] === 'USD')!;
  assert.deepEqual(usd.slice(2), [1, '15300.00', '0.00', '15300.00', '200.00', '15500.00']);
  const past = await buildTable(db!.query, f('client_funds', { from: '2025-01-01', to: '2025-01-02' }), reconcile);
  assert.deepEqual(past.rows, [], 'nothing before the money arrived');

  // Large transactions: only the 15,000.00 deposit is at or above 10,000.
  const lt = await buildTable(db!.query, f('large_transactions'), reconcile);
  assert.deepEqual(lt.rows.map((r) => [r[0], r[1], r[2], r[6], r[7]]), [['deposit', big, a.id, '15000.00', '10000.00']]);
  assert.equal((await buildTable(db!.query, f('large_transactions', { threshold: '400' }), reconcile)).rows.length, 2);

  // AML summary: counts only.
  const aml = await buildTable(db!.query, f('aml_summary'), reconcile);
  assert.deepEqual(aml.rows, [['large_deposit', 'review', 1, 0, 1], ['structuring', 'review', 1, 1, 0]]);

  // Stored exactly as made; listed with who made it; the Excel file opens.
  const g = await generateRegulatory(db!.query, f('large_transactions', { format: 'xlsx' }), staff, reconcile);
  const file = (await regulatoryFile(db!.query, g.id))!;
  assert.equal(createHash('sha256').update(file.body).digest('hex'), g.sha256);
  assert.equal(file.name, `large-transactions-${today}-to-${today}.xlsx`);
  assert.ok(unzip(file.body).get('xl/worksheets/sheet1.xml')!.includes(big));
  const csv = await generateRegulatory(db!.query, f('aml_summary'), staff, reconcile);
  const text = (await regulatoryFile(db!.query, csv.id))!.body.toString('utf8');
  assert.equal(text, '\uFEFFrule,severity,opened_in_period,closed_in_period,open_at_end\r\nlarge_deposit,review,1,0,1\r\nstructuring,review,1,1,0\r\n');
  const list = await listRegulatory(db!.query);
  assert.deepEqual(list.slice(0, 3).map((x) => [x.kind, x.createdByName]), [['aml_summary', 'Finance One'], ['large_transactions', 'Finance One'], ['reconciliation', 'Finance One']]);
  assert.deepEqual([list[0]!.rows, list[1]!.rows], [2, 1]);
  assert.equal(list[2]!.problems, 1);
  assert.equal(await regulatoryFile(db!.query, 'not-an-id'), null);
  assert.equal(await regulatoryFile(db!.query, '00000000-0000-0000-0000-000000000000'), null);

  // Nobody can change, delete or forge a stored report.
  await assert.rejects(raw(`UPDATE regulatory_reports SET row_count = 0 WHERE id = $1`, [g.id]), /append-only/);
  await assert.rejects(raw(`DELETE FROM regulatory_reports WHERE id = $1`, [g.id]), /append-only/);
  await assert.rejects(raw(`TRUNCATE regulatory_reports`), /append-only/);
  await assert.rejects(raw(`INSERT INTO regulatory_reports (kind, period_from, period_to, file_name, content_type, body, sha256, row_count, created_by)
    VALUES ('aml_summary', $1, $1, 'aml-x.csv', 'text/csv', 'a'::bytea, $2, 0, $3)`, [today, '0'.repeat(64), staff]), /check/);
  await assert.rejects(raw(`INSERT INTO regulatory_reports (kind, period_from, period_to, file_name, content_type, body, sha256, row_count, problems, created_by)
    VALUES ('aml_summary', $1, $1, 'aml-x.csv', 'text/csv', 'a'::bytea, encode(sha256('a'::bytea), 'hex'), 0, 3, $2)`, [today, staff]), /check/, 'only reconciliation has problems');
  await assert.rejects(raw(`INSERT INTO regulatory_reports (kind, period_from, period_to, file_name, content_type, body, sha256, row_count, created_by)
    VALUES ('aml_summary', '2024-01-01', '2026-01-01', 'aml-x.csv', 'text/csv', 'a'::bytea, encode(sha256('a'::bytea), 'hex'), 0, $1)`, [staff]), /check/, 'at most 366 days');
  await assert.rejects(raw(`INSERT INTO regulatory_reports (kind, period_from, period_to, file_name, content_type, body, sha256, row_count, created_by)
    VALUES ('aml_summary', $1, $1, '../etc/passwd', 'text/csv', 'a'::bytea, encode(sha256('a'::bytea), 'hex'), 0, $2)`, [today, staff]), /check/, 'safe file names only');
});
