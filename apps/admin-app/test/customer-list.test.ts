/**
 * Customers page (owner, 2026-12-15): only admins page through the newest customers; every other role searches by
 * exact email, id or account number. Abuse cases: other roles, a disabled admin, made-up page numbers and statuses.
 * Also the staff money format: each currency keeps its own decimals (JPY has none).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Staff } from '@helogen/staff';
import { testDb, newUser, type TestDb } from '../../../packages/money/test/db.ts';
import { CUSTOMER_PAGE, money, newestCustomers } from '../lib/queries.ts';

const db: TestDb | null = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';

const person = (roles: Staff['roles'], status: Staff['status'] = 'active'): Staff => ({ id: '00000000-0000-4000-8000-000000000001', email: 'x@helogen.local', name: 'X', roles, status, createdAt: new Date(0) });
const services = () => ({ query: db!.query }) as unknown as Parameters<typeof newestCustomers>[0];

test('money: each currency keeps its own decimals; JPY has none', () => {
  assert.equal(money(123456n, 'USD'), '1,234.56 USD');
  assert.equal(money(-5n, 'EUR'), '−0.05 EUR');
  assert.equal(money(0n, 'GBP'), '0.00 GBP');
  assert.equal(money(1234567n, 'JPY'), '1,234,567 JPY', 'not 12,345.67');
  assert.equal(money(-1000n, 'JPY'), '−1,000 JPY');
});

test('only an active admin browses the customer list; other roles get nothing, whatever they send', { skip: skip() }, async () => {
  await newUser(db!.query);
  for (const r of ['support', 'compliance', 'finance'] as const) {
    assert.equal(await newestCustomers(services(), person([r]), { page: '1', status: 'all' }), null, `${r} searches exactly`);
  }
  assert.equal(await newestCustomers(services(), person(['admin'], 'disabled'), {}), null, 'a disabled admin sees nothing');
  assert.ok(await newestCustomers(services(), person(['admin']), {}));
});

test('newest first, 25 a page; made-up pages and statuses fall back to safe values', { skip: skip() }, async () => {
  const q = db!.query;
  const ids: string[] = [];
  for (let i = 0; i < CUSTOMER_PAGE + 3; i++) {
    const id = (await newUser(q)).id;
    await q(`UPDATE users SET created_at = $2 WHERE id = $1 RETURNING id`, [id, new Date(Date.UTC(2031, 0, 1) - i * 60_000)]);
    ids.push(id);
  }
  await q(`UPDATE users SET status = 'locked' WHERE id = ANY($1::uuid[]) RETURNING id`, [[ids[1], ids[5]]]);
  await q(`UPDATE users SET status = 'closed' WHERE id = $1 RETURNING id`, [ids[2]]);
  const admin = person(['admin']);
  const list = (raw: { page?: unknown; status?: unknown }) => newestCustomers(services(), admin, raw);

  const p1 = (await list({}))!;
  assert.equal(p1.rows.length, CUSTOMER_PAGE);
  assert.deepEqual(p1.rows.slice(0, 3).map((r) => r.id), ids.slice(0, 3), 'newest first');
  assert.equal(p1.more, true);
  assert.equal(p1.status, 'all');
  assert.match(p1.rows[0]!.email, /^m[0-9a-f]{12}@example\.com$/, 'admins may see personal data');

  const p2 = (await list({ page: '2' }))!;
  assert.equal(p2.page, 2);
  assert.ok(p2.rows.some((r) => r.id === ids[CUSTOMER_PAGE + 2]), 'the oldest of ours is on page 2');
  assert.equal(p2.more, false);

  for (const page of ['abc', '-4', '0', '1.9', ['2', '3'], undefined]) assert.equal((await list({ page }))!.page, 1, `page ${String(page)} → 1`);
  const far = (await list({ page: '999999999' }))!;
  assert.equal(far.page, 400, 'no deep offsets');
  assert.deepEqual(far.rows, []);

  const locked = (await list({ status: 'locked' }))!;
  assert.deepEqual(locked.rows.map((r) => r.id), [ids[1], ids[5]]);
  assert.ok(locked.rows.every((r) => r.status === 'locked'));
  assert.deepEqual((await list({ status: 'closed' }))!.rows.map((r) => r.id), [ids[2]]);

  for (const status of ["locked' OR '1'='1", 'LOCKED', 'deleted', ['locked', 'closed'], 7]) {
    const r = (await list({ status }))!;
    assert.equal(r.status, 'all', `status ${JSON.stringify(status)} is not a filter`);
    assert.equal(r.rows.length, CUSTOMER_PAGE);
  }
});
