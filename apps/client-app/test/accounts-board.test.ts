import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardUrl, ordered, SORTS } from '../app/(app)/accounts/board-list.tsx';
import { effectiveLeverage, marginPercent, filterRows } from '../app/(app)/contract-specifications/table.tsx';

test('board: address keeps only known choices, default is plain /accounts', () => {
  assert.equal(boardUrl('newest', 'list'), '/accounts');
  assert.equal(boardUrl('oldest', 'grid'), '/accounts?sort=oldest&view=grid');
  for (const s of SORTS) assert.match(boardUrl(s, 'list'), /^\/accounts(\?sort=[a-z-]+)?$/);
  assert.equal(boardUrl('newest', 'list', 'demo'), '/accounts?tab=demo');
  assert.equal(boardUrl('name', 'list', 'real'), '/accounts?tab=real&sort=name');
  assert.equal(boardUrl('newest', 'list', 'x' as never), '/accounts?tab=real');
});

test('board: order picks rows by the server list; abuse: unknown or inherited ids are never shown', () => {
  const rows = { a: 'A', b: 'B' };
  const orders = { newest: ['b', 'a'], oldest: ['a', 'b', 'x', '__proto__', 'constructor'], 'balance-high': [], 'balance-low': ['a'], name: ['b'] };
  assert.deepEqual(ordered(rows, orders, 'newest'), ['B', 'A']);
  assert.deepEqual(ordered(rows, orders, 'oldest'), ['A', 'B']);
  assert.deepEqual(ordered(rows, orders, 'balance-high'), []);
  assert.deepEqual(ordered(rows, { ...orders, name: undefined as unknown as string[] }, 'name'), []);
});

test('specs: leverage is the lower cap, margin is 1/leverage', () => {
  assert.equal(effectiveLeverage(1000, 2000), 1000);
  assert.equal(effectiveLeverage(500, 200), 200);
  assert.equal(effectiveLeverage(0, 0), 1);
  assert.equal(marginPercent(100), '1%');
  assert.equal(marginPercent(2000), '0.05%');
  assert.equal(marginPercent(3), '33.33%');
  assert.equal(marginPercent(0), '100%');
});

test('specs: search stays inside the market tab; abuse: long or odd input matches nothing harmful', () => {
  const row = (symbol: string, market: 'forex' | 'crypto', name = symbol) => ({ symbol, name, market, digits: 5, contractSize: 1, minLot: '0.01', maxLot: '100', stepLot: '0.01', maxLeverage: 100, swapLong: null, swapShort: null, swapDays: null, tripleDay: null, hours: '24/7', trade: 'open' as const });
  const rows = [row('EURUSD', 'forex', 'Euro vs US Dollar'), row('GBPUSD', 'forex'), row('BTCUSD', 'crypto')];
  assert.deepEqual(filterRows(rows, 'forex', '').map((r) => r.symbol), ['EURUSD', 'GBPUSD']);
  assert.deepEqual(filterRows(rows, 'forex', ' euro ').map((r) => r.symbol), ['EURUSD']);
  assert.deepEqual(filterRows(rows, 'forex', 'btc'), []);
  assert.deepEqual(filterRows(rows, 'forex', '.*'), []);
  assert.deepEqual(filterRows(rows, 'forex', 'x'.repeat(10_000)), []);
});
