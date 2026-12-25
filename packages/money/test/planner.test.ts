// Database planner settings made by migrations (0015 sequential scans off, 0052 JIT off) reach every new connection,
// and a query that needs a full scan is not slowed down by JIT compiling (final audit, 2026-12-13: the IB report took
// 4.4 s with JIT and hit the staff portal's 5 s statement timeout).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { testDb, type TestDb } from './db.ts';

const db: TestDb | null = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';

test('planner: new connections have sequential scans off and JIT off', { skip: skip() }, async () => {
  const [r] = await db!.raw(`SELECT current_setting('enable_seqscan') AS seq, current_setting('jit') AS jit`, []);
  assert.equal(r!.seq, 'off');
  assert.equal(r!.jit, 'off');
});

test('planner: a query priced above jit_above_cost (a forced full scan) is not JIT-compiled', { skip: skip() }, async () => {
  // A table with no index can only be read by a full scan, which enable_seqscan = off prices at 10^10.
  await db!.raw(`CREATE TABLE planner_probe AS SELECT g AS x FROM generate_series(1, 50) g`, []);
  const rows = await db!.raw(`EXPLAIN (ANALYZE, FORMAT JSON) SELECT count(*) FROM planner_probe WHERE x > 10`, []);
  await db!.raw(`DROP TABLE planner_probe`, []);
  const plan = (rows[0]!['QUERY PLAN'] as { Plan: { 'Total Cost': number }; JIT?: unknown }[])[0]!;
  assert.ok(plan.Plan['Total Cost'] > 100_000, 'the full scan is priced high (enable_seqscan = off)');
  assert.equal(plan.JIT, undefined, 'no JIT section: nothing was compiled');
});
