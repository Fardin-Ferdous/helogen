/**
 * Every migration from 0025 on must roll back cleanly (owner brief, 2026-12-08):
 *  - each NNNN_name.sql has db/migrations/down/NNNN_name.down.sql;
 *  - all up, then all down (newest first), gives exactly the schema of a database built without those migrations;
 *  - up again gives exactly the full schema again (the down file left nothing behind that breaks a re-apply).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import type { Query } from '@helogen/identity';
import { testDb, MIGRATIONS_DIR, type TestDb } from './db.ts';

const FIRST_WITH_DOWN = 25;
const files = readdirSync(MIGRATIONS_DIR).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();
const reversible = files.filter((f) => Number(f.slice(0, 4)) >= FIRST_WITH_DOWN);
const downFile = (f: string) => `${MIGRATIONS_DIR}down/${f.replace(/\.sql$/, '.down.sql')}`;

/** No parameter list: the simple protocol, which allows several statements in one call (a whole migration file). */
const NO_PARAMS = undefined as unknown as unknown[];
const dbs: TestDb[] = [];
after(async () => { for (const d of dbs) await d.close(); });
const skip = () => !process.env.PG_TEST_URL && !process.env.PG_TEST && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';

/** Tables, columns, constraints, indexes, functions, triggers and sequences: what a migration may change. */
async function schema(q: Query): Promise<string> {
  const parts = await Promise.all([
    q(`SELECT table_name, column_name, data_type, is_nullable, coalesce(column_default, '') AS d FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1, 2`, []),
    q(`SELECT conrelid::regclass::text AS t, conname, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1, 2`, []),
    q(`SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1`, []),
    q(`SELECT p.proname, md5(pg_get_functiondef(p.oid)) AS h FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace ORDER BY 1, 2`, []),
    q(`SELECT tgrelid::regclass::text AS t, tgname FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1, 2`, []),
    q(`SELECT sequence_name FROM information_schema.sequences WHERE sequence_schema = 'public' ORDER BY 1`, []),
  ]);
  return JSON.stringify(parts);
}

test('every migration from 0025 on has a down file', () => {
  for (const f of reversible) assert.ok(existsSync(downFile(f)), `missing ${downFile(f)}`);
});

test('up, down, up: the schema returns exactly', { skip: skip() }, async () => {
  if (!reversible.length) return;
  const full = (await testDb())!; dbs.push(full);
  const base = (await testDb((f) => Number(f.slice(0, 4)) < FIRST_WITH_DOWN))!; dbs.push(base);
  const fullSchema = await schema(full.raw);
  const baseSchema = await schema(base.raw);
  for (const f of [...reversible].reverse()) await full.raw(readFileSync(downFile(f), 'utf8'), NO_PARAMS);
  assert.equal(await schema(full.raw), baseSchema, 'all down = the schema before those migrations');
  for (const f of reversible) await full.raw(readFileSync(`${MIGRATIONS_DIR}${f}`, 'utf8'), NO_PARAMS);
  assert.equal(await schema(full.raw), fullSchema, 'up again = the full schema');
});
