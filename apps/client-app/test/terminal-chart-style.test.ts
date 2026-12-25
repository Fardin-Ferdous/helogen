import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_STYLE, isChartStyle, styleVars, paintKey, shownDigits } from '../lib/terminal/chart-style.ts';
import { isChartPrefs } from '../lib/terminal/workspace.ts';

test('chart style: defaults and picked colours', () => {
  assert.ok(isChartStyle(DEFAULT_STYLE));
  const s = { ...DEFAULT_STYLE, up: '#2962ff', bg: '#101010', precision: 3 as const };
  assert.ok(isChartStyle(s));
  assert.deepEqual(styleVars(s), { '--tm-up': '#2962ff', '--tm-chart': '#101010' });
  assert.deepEqual(styleVars(DEFAULT_STYLE), {});
  assert.notEqual(paintKey(s), paintKey(DEFAULT_STYLE));
  assert.equal(shownDigits(s, 5), 3);
  assert.equal(shownDigits(DEFAULT_STYLE, 5), 5);
});

test('chart style: anything that could reach the style attribute is refused (abuse)', () => {
  for (const bad of ['red', '#fff', '#12345g', '#123456;background:url(x)', 'url(javascript:1)', 'var(--x)', '#ABCDEF', 5]) {
    assert.equal(isChartStyle({ ...DEFAULT_STYLE, up: bad }), false, String(bad));
  }
  assert.equal(isChartStyle({ ...DEFAULT_STYLE, precision: 9 }), false);
  assert.equal(isChartStyle({ ...DEFAULT_STYLE, precision: 1.5 }), false);
  assert.equal(isChartStyle({ ...DEFAULT_STYLE, legend: { ...DEFAULT_STYLE.legend, extra: true } }), false);
  assert.equal(isChartStyle({ ...DEFAULT_STYLE, legend: { title: true } }), false);
  assert.equal(isChartStyle({ ...DEFAULT_STYLE, css: 'x' }), false);
  assert.equal(isChartStyle({ ...DEFAULT_STYLE, watermark: 'yes' }), false);
  assert.equal(isChartStyle(null), false);
});

test('chart prefs: style is optional, checked when present', () => {
  const p = { tfPins: [1, 5], favTools: [], studyFavs: [], tz: 'UTC', breaks: false };
  assert.ok(isChartPrefs(p));
  assert.ok(isChartPrefs({ ...p, style: DEFAULT_STYLE }));
  assert.equal(isChartPrefs({ ...p, style: { ...DEFAULT_STYLE, bg: 'black' } }), false);
  assert.equal(isChartPrefs({ ...p, style: DEFAULT_STYLE, more: 1 }), false);
});

test('chart style: right margin and bars on open are optional and only from the lists (abuse)', () => {
  assert.ok(isChartStyle({ ...DEFAULT_STYLE, rightBars: 10, startBars: 200 }));
  assert.ok(isChartStyle({ ...DEFAULT_STYLE, rightBars: 0 }));
  for (const bad of [-1, 4, 1e9, '3', null, 2.5]) assert.equal(isChartStyle({ ...DEFAULT_STYLE, rightBars: bad }), false, String(bad));
  for (const bad of [0, 10, 100000, '80']) assert.equal(isChartStyle({ ...DEFAULT_STYLE, startBars: bad }), false, String(bad));
});
