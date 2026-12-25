// Live price fan-out: one read per tick for all listeners, only changes are sent, newest prices at once, and the
// per-user / total stream limits (abuse: one user opening many tabs, or many users at once).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PriceHub } from '../lib/price-hub.ts';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('price hub: one read for every listener, sends only changes, stops reading when nobody listens', async () => {
  let reads = 0, value = 'A';
  const hub = new PriceHub({ read: async () => { reads++; return value; }, fallback: 'DOWN', tickMs: 5, perUser: 3, max: 10 });
  const a: string[] = [], b: string[] = [];
  const offA = hub.listen('u1', (j) => a.push(j))!;
  const offB = hub.listen('u2', (j) => b.push(j))!;
  await wait(30);
  value = 'B';
  await wait(30);
  assert.deepEqual(a, ['A', 'B']);
  assert.deepEqual(b, ['A', 'B']);
  const c: string[] = [];
  const offC = hub.listen('u3', (j) => c.push(j))!;
  assert.deepEqual(c, ['B'], 'a new listener gets the newest prices at once');
  offA(); offB(); offC(); offC();
  assert.equal(hub.open(), 0);
  await wait(20);
  const n = reads;
  await wait(30);
  assert.equal(reads, n, 'no listeners: no reads');
});

test('price hub: a failing read sends the "down" answer, never old prices as new (abuse)', async () => {
  let fail = false;
  const hub = new PriceHub({ read: async () => { if (fail) throw new Error('x'); return 'LIVE'; }, fallback: 'DOWN', tickMs: 5, perUser: 3, max: 10 });
  const got: string[] = [];
  const off = hub.listen('u', (j) => got.push(j))!;
  await wait(20); fail = true; await wait(20);
  assert.deepEqual(got, ['LIVE', 'DOWN']);
  off();
});

test('price hub: per-user and total limits; a closed stream frees its place (abuse)', () => {
  const hub = new PriceHub({ read: async () => 'A', fallback: 'DOWN', tickMs: 1_000, perUser: 2, max: 3 });
  const o1 = hub.listen('u', () => {})!, o2 = hub.listen('u', () => {})!;
  assert.equal(hub.listen('u', () => {}), null, 'a third stream for the same user is refused');
  assert.equal(hub.canOpen('u'), false);
  const o3 = hub.listen('v', () => {})!;
  assert.equal(hub.listen('w', () => {}), null, 'the server limit holds for other users too');
  o1();
  assert.equal(hub.canOpen('u'), true);
  assert.equal(hub.open('u'), 1);
  o2(); o3();
  assert.equal(hub.open(), 0);
});
