import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TIME_ZONES, isTimeZone, pendingKindsAt } from '../lib/terminal/config.ts';

test('chart menu: every time zone in the list is one the browser knows', () => {
  for (const z of TIME_ZONES) {
    if (z === 'local') continue;
    assert.doesNotThrow(() => new Intl.DateTimeFormat('en', { timeZone: z }), z);
  }
  assert.equal(new Set(TIME_ZONES).size, TIME_ZONES.length);
});

test('chart menu: stored time zones are checked (abuse)', () => {
  assert.ok(isTimeZone('Asia/Dhaka'));
  assert.ok(isTimeZone('local'));
  for (const bad of ['asia/dhaka', 'Mars/Base', '', ' UTC', 'UTC‮', 42, null, {}, ['UTC']]) assert.equal(isTimeZone(bad), false, String(bad));
});

test('chart menu: a price makes the right pending order', () => {
  // bid 1.1000, ask 1.1002
  assert.deepEqual(pendingKindsAt(1.105, 1.1, 1.1002), { sell: 'limit', buy: 'stop' });
  assert.deepEqual(pendingKindsAt(1.095, 1.1, 1.1002), { sell: 'stop', buy: 'limit' });
  assert.deepEqual(pendingKindsAt(1.1001, 1.1, 1.1002), { sell: 'limit', buy: 'limit' }); // inside the spread
  assert.equal(pendingKindsAt(Number.NaN, 1.1, 1.1002), null);
  assert.equal(pendingKindsAt(-1, 1.1, 1.1002), null);
  assert.equal(pendingKindsAt(1.1, 0, 1.1002), null);
  assert.equal(pendingKindsAt(Infinity, 1.1, 1.1002), null);
});
