// Terminal parts from the owner's screenshots (2026-12-13): Helogen Script (hostile code, limits, no eval), stored
// preferences read back from the browser (scale, columns, Show on chart), symbol names and category lists, spread text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile, run, scriptName, highlight, isSavedScripts, DEFAULT_SCRIPT, SCRIPT_LIMITS, SCRIPTS_MAX, type Bar } from '../lib/terminal/script.ts';
import { isSettings, DEFAULT_SETTINGS, isScale, isColumns, DEFAULT_COLUMNS, moveColumn, shiftColumn, COLUMN_IDS } from '../lib/terminal/config.ts';
import { splitSymbol, symbolLabel, forexKind, filterGroup, spreadNumber } from '../lib/terminal/symbols.ts';
// Same as DEFAULT_SCALE in app/_chart/price-chart.tsx (that file pulls in CSS, which the test runner cannot load).
const DEFAULT_SCALE = { auto: true, lockRatio: false, priceOnly: false, invert: false, mode: 'regular', left: false, lastLabel: true, lastLine: true, countdown: true, plus: true };

const bars = (n: number): Bar[] => Array.from({ length: n }, (_, i) => ({ t: i * 60_000, o: 100 + i, h: 101 + i, l: 99 + i, c: 100 + i + (i % 3) - 1, v: 10 }));

test('script: the example compiles and runs; outputs have the right length', () => {
  const c = compile(DEFAULT_SCRIPT);
  assert.ok(c.ok, JSON.stringify(!c.ok && c.errors));
  if (!c.ok) return;
  const r = run(c.prog, bars(200));
  assert.ok(r.ok);
  if (r.ok) for (const p of r.out.plots) assert.equal(p.values.length, 200);
  assert.equal(scriptName(DEFAULT_SCRIPT).length > 0, true);
});

test('script: hostile code is an error with a line, never run as JavaScript', () => {
  const evil = [
    'x = constructor.constructor("return process")()',
    'x = this.process',
    'x = globalThis',
    'x = eval("1")',
    'x = Function("return 1")',
    'x = __proto__',
    'x = window.location',
    'x = require("fs")',
    'import x from "y"',
    'x = ta.sma(close, 14',
    'plot(fetch("https://example.com"))',
  ];
  for (const code of evil) {
    const c = compile(code);
    assert.equal(c.ok, false, code);
    if (!c.ok) assert.ok(c.errors.every((e) => Number.isInteger(e.line) && e.line >= 1), code);
  }
  // unknown names and functions name their line
  const c = compile('a = close\nb = foo(a)\nc = y + 1');
  assert.equal(c.ok, false);
  if (!c.ok) assert.deepEqual([...new Set(c.errors.map((e) => e.line))].sort(), [2, 3]);
});

test('script: size, line, nesting and work limits hold', () => {
  assert.equal(compile('x = 1\n'.repeat(SCRIPT_LIMITS.lines + 5)).ok, false, 'too many lines');
  assert.equal(compile(`x = ${'1+'.repeat(SCRIPT_LIMITS.chars)}1`).ok, false, 'too long');
  assert.equal(compile(`x = ${'('.repeat(SCRIPT_LIMITS.depth + 5)}1${')'.repeat(SCRIPT_LIMITS.depth + 5)}`).ok, false, 'too deep');
  assert.equal(compile(Array.from({ length: SCRIPT_LIMITS.outputs + 2 }, (_, i) => `plot(close + ${i})`).join('\n')).ok, false, 'too many outputs');
  // big lengths are capped; long runs stop at the work cap instead of freezing the page
  const heavy = compile(Array.from({ length: 40 }, (_, i) => `a${i} = ta.stdev(close, ${SCRIPT_LIMITS.len})`).join('\n') + '\nplot(a0)');
  if (heavy.ok) {
    const t0 = Date.now();
    run(heavy.prog, bars(SCRIPT_LIMITS.bars));
    assert.ok(Date.now() - t0 < 5_000, 'stops in time');
  }
  assert.equal(compile(`x = ta.sma(close, ${SCRIPT_LIMITS.len + 1})`).ok, false, 'length above the cap');
});

test('script: control characters and bad colours are refused; highlight keeps the text', () => {
  assert.equal(compile('x = 1‮\nplot(x)').ok, false);
  assert.equal(compile('x = 1\u0000').ok, false);
  assert.equal(compile('plot(close, color="red; background:url(x)")').ok, false);
  const line = 'plot(ta.sma(close, 14), "MA", color=#FF0000) // note';
  assert.equal(highlight(line).map((p) => p.text).join(''), line);
});

test('script: saved scripts read back only in the right shape', () => {
  const ok = { id: 'a1b2c3d4e5', name: 'CRT', code: 'plot(close)', at: Date.now() };
  assert.equal(isSavedScripts([ok]), true);
  assert.equal(isSavedScripts([{ ...ok, extra: 1 }]), false);
  assert.equal(isSavedScripts([{ ...ok, code: 'x'.repeat(SCRIPT_LIMITS.chars + 1) }]), false);
  assert.equal(isSavedScripts(Array.from({ length: SCRIPTS_MAX + 1 }, (_, i) => ({ ...ok, id: `id${i}xxxxxx` }))), false);
  assert.equal(isSavedScripts('[]'), false);
});

test('settings: Show on chart shape, impacts and alignment', () => {
  assert.equal(isSettings(DEFAULT_SETTINGS), true);
  assert.equal(isSettings({ ...DEFAULT_SETTINGS, align: 'middle' }), false);
  assert.equal(isSettings({ ...DEFAULT_SETTINGS, impacts: { ...DEFAULT_SETTINGS.impacts, high: 'yes' } }), false);
  assert.equal(isSettings({ ...DEFAULT_SETTINGS, impacts: { high: true } }), false);
  const { signals: _s, ...old } = DEFAULT_SETTINGS;
  assert.equal(isSettings(old), false, 'an older stored shape falls back to the defaults');
});

test('price scale: stored options read back only in the right shape', () => {
  assert.equal(isScale(DEFAULT_SCALE), true);
  assert.equal(isScale({ ...DEFAULT_SCALE, mode: 'cubic' }), false);
  assert.equal(isScale({ ...DEFAULT_SCALE, invert: 1 }), false);
  assert.equal(isScale({ ...DEFAULT_SCALE, x: true }), false);
  assert.equal(isScale(null), false);
});

test('columns: every column once; drag and keyboard moves keep them all', () => {
  assert.equal(isColumns(DEFAULT_COLUMNS), true);
  assert.equal(isColumns(DEFAULT_COLUMNS.slice(1)), false);
  assert.equal(isColumns([...DEFAULT_COLUMNS.slice(1), DEFAULT_COLUMNS[1]]), false, 'duplicates');
  assert.equal(isColumns(DEFAULT_COLUMNS.map((c, i) => (i ? c : { id: 'evil', on: true }))), false);
  const moved = moveColumn(DEFAULT_COLUMNS, 'ticket', 'type');
  assert.equal(moved[0]!.id, 'ticket');
  assert.equal(isColumns(moved), true);
  const down = moveColumn(DEFAULT_COLUMNS, 'type', 'volume');
  assert.deepEqual(down.slice(0, 2).map((c) => c.id), ['volume', 'type']);
  assert.deepEqual(shiftColumn(DEFAULT_COLUMNS, 'type', -1), DEFAULT_COLUMNS, 'first stays first');
  assert.equal(shiftColumn(DEFAULT_COLUMNS, 'type', 1)[1]!.id, 'type');
  assert.equal(COLUMN_IDS.length, DEFAULT_COLUMNS.length);
});

test('symbols: names like the reference and category lists', () => {
  assert.deepEqual(splitSymbol('ETHBTC'), { base: 'ETH', quote: 'BTC' });
  assert.deepEqual(splitSymbol('BTCUSDT'), { base: 'BTC', quote: 'USDT' });
  assert.equal(splitSymbol('USOIL'), null);
  assert.equal(symbolLabel('BTCUSD', 'crypto'), 'BTC');
  assert.equal(symbolLabel('ETHBTC', 'crypto'), 'ETH/BTC');
  assert.equal(symbolLabel('BTCUSDT', 'crypto'), 'BTC/USDT');
  assert.equal(symbolLabel('EURUSD', 'forex'), 'EUR/USD');
  assert.equal(symbolLabel('XAUUSD', 'metals'), 'XAU/USD');
  assert.equal(symbolLabel('USOIL', 'energy'), 'USOIL');
  assert.equal(forexKind('EURUSD'), 'majors');
  assert.equal(forexKind('EURGBP'), 'minors');
  assert.equal(forexKind('USDTRY'), 'exotic');
  const q = [{ symbol: 'EURUSD', category: 'forex' }, { symbol: 'BTCUSD', category: 'crypto' }, { symbol: 'XAUUSD', category: 'metals' }];
  assert.deepEqual(filterGroup('favorites', q, ['XAUUSD', 'GONE'], null).map((x) => x.symbol), ['XAUUSD'], 'favourites keep their order, unknown ones drop');
  assert.deepEqual(filterGroup('crypto', q, [], null).map((x) => x.symbol), ['BTCUSD']);
  assert.deepEqual(filterGroup('mostTraded', q, [], { day: {}, popular: ['XAUUSD', 'EURUSD'] }).map((x) => x.symbol), ['XAUUSD', 'EURUSD']);
  const day = { day: { EURUSD: { open: 100, closes: [101] }, BTCUSD: { open: 100, closes: [90] }, XAUUSD: { open: null, closes: [5] } }, popular: [] };
  assert.deepEqual(filterGroup('topMovers', q, [], day).map((x) => x.symbol), ['BTCUSD', 'EURUSD'], 'unknown opens are left out, never guessed');
  assert.equal(filterGroup('all', q, [], null).length, 3);
});

test('spread text: pips on 3/5 digits, price gap otherwise, nothing for bad prices', () => {
  assert.equal(spreadNumber('1.07836', '1.07842', 5), '0.6');
  assert.equal(spreadNumber('48006.12', '48012.52', 2), '6.40');
  assert.equal(spreadNumber('1.2', '1.1', 1), null);
  assert.equal(spreadNumber(null, '1', 0), null);
  assert.equal(spreadNumber('abc', '1.0', 1), null);
});
