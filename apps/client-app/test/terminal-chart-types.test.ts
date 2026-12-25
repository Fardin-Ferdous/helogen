import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHART_TYPES, isChartType, niceBox, autoBox, heikinAshi, renko, rangeBars, kagi, pointFigure, lineBreak, typeBars, BRICKS_MAX, type TBar } from '../lib/terminal/chart-types.ts';

const T0 = Date.UTC(2026, 11, 14);
const bar = (i: number, o: number, h: number, l: number, c: number): TBar => ({ t: T0 + i * 60_000, o, h, l, c, v: 1 });
const closes = (cs: number[]) => cs.map((c, i) => bar(i, i ? cs[i - 1]! : c, Math.max(c, i ? cs[i - 1]! : c), Math.min(c, i ? cs[i - 1]! : c), c));
const increasing = (a: TBar[]) => a.every((b, i) => !i || b.t > a[i - 1]!.t);

test('chart types: list and box sizes', () => {
  assert.equal(CHART_TYPES.length, 12);
  assert.ok(isChartType('pnf') && !isChartType('PNF') && !isChartType('') && !isChartType(null));
  assert.equal(niceBox(0.0004, 0.00001), 0.0005);
  assert.equal(niceBox(17, 0.01), 20);
  assert.equal(niceBox(2.4, 0.01), 2.5);
  assert.equal(niceBox(0, 0.01), 0.01); // never below one price step
  assert.equal(niceBox(Number.NaN, 0.01), 0.01);
  assert.equal(autoBox([bar(0, 1, 1, 1, 1)], 0.01), 0.01);
});

test('chart types: Heikin Ashi', () => {
  const ha = heikinAshi([bar(0, 10, 12, 9, 11), bar(1, 11, 13, 10, 12)]);
  assert.equal(ha[0]!.c, (10 + 12 + 9 + 11) / 4);
  assert.equal(ha[0]!.o, 10.5);
  assert.equal(ha[1]!.o, (ha[0]!.o + ha[0]!.c) / 2);
  assert.ok(ha.every((b) => b.h >= Math.max(b.o, b.c) && b.l <= Math.min(b.o, b.c)));
});

test('chart types: Renko bricks need two boxes to turn', () => {
  const r = renko(closes([100, 101, 102, 103, 102.5, 101.9, 100.9]), 1);
  assert.deepEqual(r.map((b) => [b.o, b.c]), [[100, 101], [101, 102], [102, 103], [102, 101]]);
  assert.ok(increasing(r));
  // one big candle makes several bricks with times kept in order
  const big = renko(closes([100, 110]), 1);
  assert.equal(big.length, 10);
  assert.ok(increasing(big));
  assert.deepEqual(renko(closes([100, 110]), 0), []);
  assert.deepEqual(renko(closes([100, 110]), -1), []);
});

test('chart types: range bars all span one range (except the one still forming)', () => {
  const r = rangeBars([bar(0, 100, 104.5, 99.5, 104), bar(1, 104, 106, 101, 102)], 2);
  assert.ok(r.length >= 3);
  assert.ok(r.slice(0, -1).every((b) => Math.abs(b.h - b.l - 2) < 1e-9));
  assert.ok(increasing(r));
});

test('chart types: Kagi turns on the reversal amount and thickens above a shoulder', () => {
  const k = kagi(closes([100, 103, 105, 102, 101, 104, 107]), 3);
  assert.deepEqual(k.map((b) => [b.o, b.c]), [[100, 105], [105, 101], [101, 107]]);
  assert.equal(k[2]!.thick, true);
  const down = kagi(closes([100, 97, 95, 99, 93]), 3);
  assert.equal(down[down.length - 1]!.thick, false); // broke the last waist
});

test('chart types: Point & Figure columns and line break', () => {
  const pf = pointFigure(closes([100, 101, 102, 103, 104, 101, 100, 99]), 1, 3);
  assert.equal(pf.length, 2);
  assert.ok(pf[0]!.c > pf[0]!.o && pf[1]!.c < pf[1]!.o); // X column then O column
  const lb = lineBreak(closes([100, 101, 102, 103, 102.5, 99]), 3);
  assert.deepEqual(lb.map((b) => [b.o, b.c]), [[100, 101], [101, 102], [102, 103], [102, 99]]);
});

test('chart types: built bars are capped (abuse: huge move, tiny box)', () => {
  const r = typeBars('renko', closes([1, 1_000_000]), 0.01, 0.01).bars;
  assert.ok(r.length <= BRICKS_MAX);
  assert.ok(increasing(r));
  assert.deepEqual(typeBars('candles', closes([1, 2]), 0.01).box, null);
  assert.ok((typeBars('renko', closes([1, 2, 3, 4, 5]), 0.01).box ?? 0) > 0);
});
