import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sma, ema, bollinger, rsi, macd, isIndicatorList } from '../lib/indicators.ts';

const close = (a: number, b: number) => Math.abs(a - b) < 1e-9;

test('moving averages: exact values, null until there is enough history (never a made-up value)', () => {
  assert.deepEqual(sma([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4]);
  assert.deepEqual(sma([1, 2], 3), [null, null]);
  const e = ema([1, 2, 3, 4, 5], 3); // seed = 2, a = 0.5 → 3, 4
  assert.deepEqual(e, [null, null, 2, 3, 4]);
  assert.deepEqual(ema([1, 2], 3), [null, null]);
  assert.deepEqual(sma([], 5), []);
  assert.deepEqual(sma([1, 2, 3], 0), [null, null, null]);
});

test('Bollinger bands: middle is the average, bands are ± k population deviations', () => {
  const b = bollinger([2, 4, 4, 4, 5, 5, 7, 9], 8, 2); // the classic set: mean 5, deviation 2
  assert.equal(b.mid[7], 5); assert.equal(b.upper[7], 9); assert.equal(b.lower[7], 1);
  assert.equal(b.upper[6], null);
  const flat = bollinger([3, 3, 3], 3, 2);
  assert.equal(flat.upper[2], 3); assert.equal(flat.lower[2], 3);
});

test('RSI: 100 when only rising, 0 when only falling, 50 when flat, Wilder smoothing after that', () => {
  assert.equal(rsi([1, 2, 3, 4, 5], 4)[4], 100);
  assert.equal(rsi([5, 4, 3, 2, 1], 4)[4], 0);
  assert.equal(rsi([2, 2, 2, 2, 2], 4)[4], 50);
  assert.deepEqual(rsi([1, 2, 3], 4), [null, null, null]);
  // n = 2: first gains 1,1 → avg gain 1, loss 0 → 100; then a drop of 2: gain (1·1+0)/2 = 0.5, loss (0+2)/2 = 1 → 33.33
  const r = rsi([1, 2, 3, 1], 2);
  assert.equal(r[2], 100);
  assert.ok(close(r[3]!, 100 - 100 / 1.5));
  for (const x of rsi([1, 3, 2, 5, 4, 6, 3, 7, 8, 2], 3)) if (x !== null) assert.ok(x >= 0 && x <= 100);
});

test('MACD: fast minus slow EMA; signal and histogram start only once defined', () => {
  const v = Array.from({ length: 40 }, (_, i) => 100 + i); // a steady rise
  const m = macd(v, 12, 26, 9);
  assert.equal(m.line[24], null); assert.notEqual(m.line[25], null);
  assert.equal(m.signal[32], null); assert.notEqual(m.signal[33], null); // 26 + 9 - 2
  // In a straight line both EMAs lag by (n - 1) / 2 bars: MACD = (26 - 12) / 2 = 7.
  assert.ok(close(m.line[39]!, 7));
  assert.ok(close(m.hist[39]!, m.line[39]! - m.signal[39]!));
  assert.deepEqual(macd([1, 2, 3], 12, 26, 9).line, [null, null, null]);
});

test('saved indicator choice from the browser is checked before use', () => {
  assert.equal(isIndicatorList(['ma', 'rsi']), true);
  assert.equal(isIndicatorList([]), true);
  assert.equal(isIndicatorList(['ma', 'ma']), false);
  assert.equal(isIndicatorList(['vwap']), false);
  assert.equal(isIndicatorList('ma'), false);
  assert.equal(isIndicatorList(['ma', 'ema', 'bb', 'rsi', 'macd', 'ma']), false);
});
