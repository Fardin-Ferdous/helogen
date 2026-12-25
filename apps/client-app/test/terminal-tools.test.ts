import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanText, isDrawing, isDrawMap, snap, record, undo, redo, measure, EMPTY_HISTORY, BRUSH_MAX, PATTERN_POINTS, TEXT_MAX, type Drawing } from '../lib/terminal/drawings.ts';
import {
  barLeftMs, countdownText, isTf, isChartType, isLayout, layoutShows, isSettings, DEFAULT_SETTINGS, isSaved, isSavedList, SAVED_MAX,
  isAlert, isAlertList, ALERTS_MAX, alertDir, crossed, savedName, localId, type PriceAlert,
} from '../lib/terminal/config.ts';

const T = Date.UTC(2026, 11, 14, 10, 0);

test('drawings: every kind passes when well formed', () => {
  const ok: Drawing[] = [
    { kind: 'h', price: 1.1 },
    { kind: 't', t1: T, p1: 1, t2: T + 60_000, p2: 2 },
    { kind: 'fib', t1: T, p1: 1, t2: T + 60_000, p2: 2 },
    { kind: 'rect', t1: T, p1: 1, t2: T + 60_000, p2: 2 },
    { kind: 'path', style: 'pattern', pts: [{ t: T, p: 1 }, { t: T + 1, p: 2 }] },
    { kind: 'path', style: 'brush', pts: [{ t: T, p: 1 }, { t: T + 1, p: 2 }] },
    { kind: 'text', t: T, p: 1, text: 'Entry here' },
    { kind: 'emoji', t: T, p: 1, emoji: '🚀' },
  ];
  for (const d of ok) assert.equal(isDrawing(d), true, JSON.stringify(d));
});

test('drawings: hostile or broken storage is dropped, never trusted', () => {
  const bad: unknown[] = [
    null, 'x', 42, [], {}, { kind: 'script' }, { kind: 'h', price: NaN }, { kind: 'h', price: Infinity }, { kind: 'h', price: '1' },
    { kind: 't', t1: -1, p1: 1, t2: T, p2: 1 }, { kind: 't', t1: T, p1: 1, t2: 9e15, p2: 1 },
    { kind: 'path', style: 'brush', pts: [{ t: T, p: 1 }] },
    { kind: 'path', style: 'pattern', pts: Array.from({ length: PATTERN_POINTS + 1 }, (_, i) => ({ t: T + i, p: 1 })) },
    { kind: 'path', style: 'brush', pts: Array.from({ length: BRUSH_MAX + 1 }, (_, i) => ({ t: T + i, p: 1 })) },
    { kind: 'path', style: 'spray', pts: [{ t: T, p: 1 }, { t: T, p: 2 }] },
    { kind: 'text', t: T, p: 1, text: '<img src=x onerror=alert(1)>'.repeat(5) }, // too long
    { kind: 'text', t: T, p: 1, text: 'abc‮def' }, // bidi override
    { kind: 'text', t: T, p: 1, text: 'a\u0000b' },
    { kind: 'text', t: T, p: 1, text: '  padded  ' }, // stored text must already be clean
    { kind: 'emoji', t: T, p: 1, emoji: '💣' }, // not on the sticker list
    { kind: 'emoji', t: T, p: 1, emoji: '<b>' },
  ];
  for (const d of bad) assert.equal(isDrawing(d), false, JSON.stringify(d));
});

test('cleanText: trims, limits length, blocks control and bidi characters', () => {
  assert.equal(cleanText('  Hello  '), 'Hello');
  assert.equal(cleanText(''), null);
  assert.equal(cleanText('   '), null);
  assert.equal(cleanText('x'.repeat(TEXT_MAX)), 'x'.repeat(TEXT_MAX));
  assert.equal(cleanText('x'.repeat(TEXT_MAX + 1)), null);
  assert.equal(cleanText('a​b'), null);
  assert.equal(cleanText('a⁦b'), null);
  assert.equal(cleanText(5), null);
  assert.equal(cleanText('বাংলা লেখা'), 'বাংলা লেখা');
});

test('drawing map: symbol keys and counts are limited', () => {
  const one: Drawing = { kind: 'h', price: 1 };
  assert.equal(isDrawMap({ EURUSD: [one] }), true);
  assert.equal(isDrawMap({ 'eurusd<': [one] }), false);
  assert.equal(isDrawMap({ __proto__x: [one] }), false);
  assert.equal(isDrawMap({ EURUSD: Array(51).fill(one) }), false);
  assert.equal(isDrawMap(Object.fromEntries(Array.from({ length: 61 }, (_, i) => [`SYM${String(i).padStart(3, '0')}`, []]))), false);
  assert.equal(isDrawMap([one]), false);
});

test('magnet snaps to the nearest OHLC value only when close on screen', () => {
  const bar = { o: 10, h: 12, l: 9, c: 11 };
  assert.deepEqual(snap({ t: T, p: 11.9 }, bar, 100), { t: T, p: 12 });
  assert.deepEqual(snap({ t: T, p: 11.4 }, bar, 10), { t: T, p: 11 }); // 4px from close
  assert.deepEqual(snap({ t: T, p: 20 }, bar, 100), { t: T, p: 20 }); // too far
  assert.deepEqual(snap({ t: T, p: 11.9 }, null, 100), { t: T, p: 11.9 });
  assert.deepEqual(snap({ t: T, p: 11.9 }, bar, 0), { t: T, p: 11.9 });
});

test('undo and redo walk the history and stop at the ends', () => {
  const a: Drawing[] = [];
  const b: Drawing[] = [{ kind: 'h', price: 1 }];
  const c: Drawing[] = [...b, { kind: 'h', price: 2 }];
  let h = record(EMPTY_HISTORY, a); // a → b
  h = record(h, b); // b → c
  const u1 = undo(h, c)!; assert.deepEqual(u1.now, b);
  const u2 = undo(u1.h, u1.now)!; assert.deepEqual(u2.now, a);
  assert.equal(undo(u2.h, u2.now), null);
  const r1 = redo(u2.h, u2.now)!; assert.deepEqual(r1.now, b);
  const r2 = redo(r1.h, r1.now)!; assert.deepEqual(r2.now, c);
  assert.equal(redo(r2.h, r2.now), null);
  // a new change clears redo
  assert.deepEqual(record(u1.h, b).future, []);
  // history is capped
  let big = EMPTY_HISTORY; for (let i = 0; i < 80; i++) big = record(big, []);
  assert.equal(big.past.length, 50);
});

test('ruler text', () => {
  assert.deepEqual(measure({ t: T, p: 100 }, { t: T, p: 105 }, 2, 7), { diff: '+5.00', pct: '+5.00%', bars: 7 });
  assert.deepEqual(measure({ t: T, p: 100 }, { t: T, p: 99 }, 1, 1), { diff: '-1.0', pct: '-1.00%', bars: 1 });
  assert.equal(measure({ t: T, p: 0 }, { t: T, p: 1 }, 0, 0).pct, '+0.00%');
});

test('bar countdown is aligned to UTC frames', () => {
  assert.equal(barLeftMs(1, Date.UTC(2026, 0, 1, 0, 0, 15)), 45_000);
  assert.equal(barLeftMs(15, Date.UTC(2026, 0, 1, 0, 14, 0)), 60_000);
  assert.equal(countdownText(45_000), '00:45');
  assert.equal(countdownText(3_725_000), '1:02:05');
  assert.equal(countdownText(-5), '00:00');
});

test('preference shapes: frames, types, layouts, settings', () => {
  assert.equal(isTf(15), true); assert.equal(isTf(7), false); assert.equal(isTf('15'), false);
  assert.equal(isChartType('bars'), true); assert.equal(isChartType('heikin'), true); assert.equal(isChartType('heiken'), false);
  assert.equal(isLayout('chart'), true); assert.equal(isLayout('x'), false);
  assert.deepEqual(layoutShows('chart'), { panel: false, positions: false });
  assert.deepEqual(layoutShows('full'), { panel: true, positions: true });
  assert.equal(isSettings(DEFAULT_SETTINGS), true);
  assert.equal(isSettings({ ...DEFAULT_SETTINGS, grid: 'yes' }), false);
  assert.equal(isSettings({ ...DEFAULT_SETTINGS, extra: true }), false);
  assert.equal(isSettings(null), false);
});

test('saved charts: checked again on load; bad names, symbols or sizes are dropped', () => {
  const s = { id: 'abc123def', name: 'EURUSD 15m · 13 Dec 18:42'.replace('·', ''), symbol: 'EURUSD', tf: 15, type: 'candles', indicators: [], drawings: [], at: T };
  assert.equal(isSaved(s), true);
  assert.equal(isSaved({ ...s, name: '<script>' }), false);
  assert.equal(isSaved({ ...s, symbol: '../etc' }), false);
  assert.equal(isSaved({ ...s, id: 'X' }), false);
  assert.equal(isSaved({ ...s, drawings: [{ kind: 'emoji', t: T, p: 1, emoji: '💣' }] }), false);
  assert.equal(isSavedList(Array(SAVED_MAX + 1).fill(s)), false);
  const name = savedName('EURUSD', '15m', T, 'en');
  assert.ok(name.length <= 40 && /^EURUSD 15m/.test(name));
  assert.equal(isSaved({ ...s, name }), true);
});

test('price alerts fire once, from the side they started on', () => {
  const base = { symbol: 'EURUSD', at: T, hit: null };
  const up: PriceAlert = { id: 'aaaaaaaa', price: 1.1, dir: alertDir(1.1, 1.05), ...base };
  const down: PriceAlert = { id: 'bbbbbbbb', price: 1.0, dir: alertDir(1.0, 1.05), ...base };
  assert.equal(up.dir, 'above'); assert.equal(down.dir, 'below');
  assert.deepEqual(crossed([up, down], 'EURUSD', 1.07).map((a) => a.id), []);
  assert.deepEqual(crossed([up, down], 'EURUSD', 1.1).map((a) => a.id), ['aaaaaaaa']);
  assert.deepEqual(crossed([up, down], 'EURUSD', 0.99).map((a) => a.id), ['bbbbbbbb']);
  assert.deepEqual(crossed([{ ...up, hit: T }], 'EURUSD', 1.2), []);
  assert.deepEqual(crossed([up], 'GBPUSD', 1.2), []);
  assert.equal(isAlert(up), true);
  assert.equal(isAlert({ ...up, price: -1 }), false);
  assert.equal(isAlert({ ...up, price: NaN }), false);
  assert.equal(isAlert({ ...up, dir: 'sideways' }), false);
  assert.equal(isAlertList(Array(ALERTS_MAX + 1).fill(up)), false);
});

test('local ids are short and random', () => {
  const a = localId(), b = localId();
  assert.match(a, /^[a-z0-9]{6,32}$/);
  assert.notEqual(a, b);
});
