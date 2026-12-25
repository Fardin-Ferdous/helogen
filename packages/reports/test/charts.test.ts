/**
 * Chart geometry (Step 26): nice ticks with zero on the axis, bars above and below zero, every day present, labels
 * thinned, an empty series drawn as empty, and bad numbers never break the drawing.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barChart, fillDays, niceStep, shortNumber } from '../src/charts.ts';

test('nice steps and short numbers', () => {
  assert.equal(niceStep(100), 50);
  assert.equal(niceStep(7), 2);
  assert.equal(niceStep(0), 1);
  assert.equal(niceStep(Number.NaN), 1);
  assert.equal(shortNumber(1250), '1.3k');
  assert.equal(shortNumber(-2_000_000), '−2M');
  assert.equal(shortNumber(12.345), '12.35');
});

test('days filled in order', () => {
  const m = new Map([['2026-12-02', 5]]);
  assert.deepEqual(fillDays({ from: '2026-11-30', to: '2026-12-02', days: 3 }, (d) => m.get(d), 0), [
    { day: '2026-11-30', value: 0 }, { day: '2026-12-01', value: 0 }, { day: '2026-12-02', value: 5 },
  ]);
});

test('bars around zero', () => {
  const c = barChart([{ label: 'a', value: 30, text: '30' }, { label: 'b', value: -10, text: '−10' }, { label: 'c', value: 0, text: '0' }], { width: 300, height: 200 });
  const zero = c.ticks.find((t) => t.text === '0')!;
  assert.equal(zero.y, c.zeroY, 'zero is a tick');
  const [a, b, z] = c.bars;
  assert.ok(a!.y + a!.h <= c.zeroY + 1e-9 && !a!.negative, 'up from zero');
  assert.ok(Math.abs(b!.y - c.zeroY) < 1e-9 && b!.negative && b!.h > 0, 'down from zero');
  assert.equal(z!.h, 0);
  assert.ok(a!.h > b!.h * 2.5, 'heights in proportion');
  assert.ok(c.bars.every((x) => x.x >= c.plot.left && x.x + x.w <= c.plot.right + 1e-9));
  assert.ok(c.ticks[0]!.y >= c.plot.bottom - 1e-9 && c.ticks.at(-1)!.y <= c.plot.top + 1e-9, 'ticks cover the plot, bottom to top');
  assert.equal(c.empty, false);
});

test('labels thinned, empty and bad input', () => {
  const pts = Array.from({ length: 30 }, (_, i) => ({ label: String(i), value: i, text: String(i) }));
  assert.equal(barChart(pts).xLabels.length, 6);
  assert.equal(barChart(pts).bars.length, 30);
  const e = barChart(pts.map((p) => ({ ...p, value: 0 })));
  assert.equal(e.empty, true);
  assert.ok(e.bars.every((x) => x.h === 0));
  const bad = barChart([{ label: 'x', value: Number.NaN, text: '' }, { label: 'y', value: Infinity, text: '' }]);
  assert.ok(bad.bars.every((x) => Number.isFinite(x.y) && Number.isFinite(x.h)));
  assert.deepEqual(barChart([]).bars, []);
  const counts = barChart([{ label: 'a', value: 1, text: '1' }], { integer: true });
  assert.deepEqual(counts.ticks.map((t) => t.text), ['0', '1'], 'whole-number ticks for counts');
});
