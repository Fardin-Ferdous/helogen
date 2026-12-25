import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isLayoutData, isSavedLayout, isChartPrefs, isLayoutName, isLayoutId, isGridId, gridCount, freeName, GRIDS, DEFAULT_SYNC, LAYOUT_BYTES_MAX, type LayoutData } from '../lib/terminal/workspace.ts';
import { newStudy } from '../lib/terminal/studies.ts';
import { newShape } from '../lib/terminal/shapes.ts';

const chart = { symbol: 'EURUSD', tf: 15, type: 'candles', studies: [newStudy('rsi', 'abcd1')], drawings: [newShape('hline', [{ t: 1, p: 1.1 }], 'shp001')] };
const good: LayoutData = { grid: '1', sync: DEFAULT_SYNC, charts: [chart] } as LayoutData;
const ID = '3f2b8c1e-9a7d-4e21-8b55-0c6f1d2e3a4b';

test('workspace: a normal layout and its saved form pass', () => {
  assert.ok(isLayoutData(good));
  assert.ok(isSavedLayout({ id: ID, name: 'EURUSD 15m', at: 1, data: good }));
  assert.ok(isLayoutData({ grid: '4', sync: { ...DEFAULT_SYNC, symbol: true }, charts: [chart, chart, chart, chart] }));
  for (const g of Object.keys(GRIDS)) assert.ok(isGridId(g) && gridCount(g as keyof typeof GRIDS) >= 1 && gridCount(g as keyof typeof GRIDS) <= 16);
});

test('workspace: bad layouts are refused (abuse)', () => {
  assert.equal(isLayoutData({ ...good, grid: '5' }), false);
  assert.equal(isLayoutData({ ...good, grid: '4' }), false); // 4 cells, 1 chart
  assert.equal(isLayoutData({ ...good, extra: 1 }), false);
  assert.equal(isLayoutData({ ...good, sync: { ...DEFAULT_SYNC, evil: true } }), false);
  assert.equal(isLayoutData({ ...good, charts: [{ ...chart, symbol: 'eurusd<script>' }] }), false);
  assert.equal(isLayoutData({ ...good, charts: [{ ...chart, tf: 7 }] }), false);
  assert.equal(isLayoutData({ ...good, charts: [{ ...chart, type: 'svg' }] }), false);
  assert.equal(isLayoutData({ ...good, charts: [{ ...chart, studies: [{ ...newStudy('rsi', 'abcd1'), inputs: [0, 0] }] }] }), false);
  assert.equal(isLayoutData({ ...good, charts: [{ ...chart, drawings: [{ kind: 'nope' }] }] }), false);
  assert.equal(isLayoutData({ ...good, charts: [{ ...chart, owner: 'someone-else' }] }), false);
  // too big as a whole, even when every part passes alone
  const note = (i: number) => ({ ...newShape('note', [{ t: i, p: 1 }], `n${String(i).padStart(5, '0')}`), text: 'x'.repeat(200) });
  const heavy = { ...chart, drawings: Array.from({ length: 200 }, (_, i) => note(i)) };
  const big = { grid: '9', sync: DEFAULT_SYNC, charts: Array.from({ length: 9 }, () => heavy) };
  assert.ok(JSON.stringify(big).length > LAYOUT_BYTES_MAX);
  assert.equal(isLayoutData(big), false);
  assert.equal(isSavedLayout({ id: 'not-a-uuid', name: 'x', at: 1, data: good }), false);
  assert.equal(isSavedLayout({ id: ID, name: 'x', at: Number.NaN, data: good }), false);
});

test('workspace: names and ids', () => {
  assert.ok(isLayoutName('My EURUSD (2)'));
  assert.ok(isLayoutName('চার্ট ১'));
  for (const bad of ['', ' lead', 'trail ', 'a'.repeat(41), '<b>x</b>', 'a‮b', 'a\nb', "x'; DROP TABLE", 5]) assert.equal(isLayoutName(bad), false, String(bad));
  assert.ok(isLayoutId(ID));
  assert.equal(isLayoutId(ID.toUpperCase()), false);
  assert.equal(isLayoutId(`${ID} OR 1=1`), false);
  assert.equal(freeName('EURUSD 15m', ['eurusd 15m']), 'EURUSD 15m (2)');
  assert.equal(freeName('EURUSD 15m', ['EURUSD 15m', 'EURUSD 15m (2)']), 'EURUSD 15m (3)');
  assert.equal(freeName('<script>', []), 'script');
  assert.ok(isLayoutName(freeName('x'.repeat(80), [])));
});

test('workspace: pins and favourites', () => {
  const p = { tfPins: [1, 5, 15], favTools: ['trend', 'fib'], studyFavs: ['rsi'], tz: 'Asia/Dhaka', breaks: true };
  assert.ok(isChartPrefs(p));
  assert.equal(isChartPrefs({ ...p, tz: 'Mars/Base' }), false);
  assert.equal(isChartPrefs({ ...p, tfPins: [1, 1] }), false);
  assert.equal(isChartPrefs({ ...p, favTools: ['rm -rf'] }), false);
  assert.equal(isChartPrefs({ ...p, studyFavs: ['eval'] }), false);
  assert.equal(isChartPrefs({ ...p, breaks: 'yes' }), false);
  assert.equal(isChartPrefs({ ...p, token: 'x' }), false);
  assert.equal(isChartPrefs(null), false);
});
