// Chart axis maths: every value must sit inside the axis (the first and last tick cover the lowest and highest value).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { niceTicks } from '../src/components/Charts.tsx';

test('chart axis always covers the lowest and highest value, with zero included', () => {
  const cases: [number, number][] = [[-560_000, 0], [0, 47_000], [-412_345, 288_001], [-1, 1], [0, 0], [-219_600, 132_240], [5, 5], [-9_999_999_999, 123]];
  for (const [lo, hi] of cases) {
    const t = niceTicks(Math.min(lo, 0), Math.max(hi, 0));
    assert.ok(t[0]! <= Math.min(lo, 0), `${lo}..${hi}: first tick ${t[0]}`);
    assert.ok(t[t.length - 1]! >= Math.max(hi, 0), `${lo}..${hi}: last tick ${t.at(-1)}`);
    assert.ok(t.length >= 2 && t.length <= 7, `${lo}..${hi}: ${t.length} ticks`);
  }
});

test('charts render an accessible picture plus a table view; text is escaped; works with one point and with none', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { UIProvider, LineChart, BarChart } = await import('../src/index.ts');
  const pts = [{ day: '2026-12-05', minor: '-12500' }, { day: '2026-12-06', minor: '0' }, { day: '2026-12-07', minor: '30000' }];
  const props = { currency: 'USD', title: 'Result <script>', tableLabel: 'Show as table', dayLabel: 'Day', valueLabel: 'Result' };
  for (const C of [LineChart, BarChart]) {
    const h = renderToStaticMarkup(<UIProvider locale="en"><C points={pts} {...props} /></UIProvider>);
    assert.match(h, /role="img"/);
    assert.match(h, /<details class="h-chart__table">/);
    assert.match(h, /\+\$300\.00/);
    assert.match(h, /−\$125\.00/);
    assert.doesNotMatch(h, /<script>/);
    assert.match(h, /Result &lt;script&gt;/);
    assert.doesNotMatch(h, /NaN|Infinity/);
    for (const p of [[pts[0]!], []]) assert.doesNotMatch(renderToStaticMarkup(<UIProvider locale="en"><C points={p} {...props} /></UIProvider>), /NaN|Infinity/);
  }
  // Bars: profit up (buy colour class), loss down (sell colour class), nothing drawn for a zero day.
  const b = renderToStaticMarkup(<UIProvider locale="en"><BarChart points={pts} {...props} /></UIProvider>);
  assert.equal((b.match(/h-chart__bar--up/g) ?? []).length, 1);
  assert.equal((b.match(/h-chart__bar--down/g) ?? []).length, 1);
});
