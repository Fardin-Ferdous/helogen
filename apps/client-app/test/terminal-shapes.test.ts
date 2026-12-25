import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SHAPE_TOOLS, toolDef, newShape, isShape, isShapeMap, isAnyDrawing, shapeOf, shapesOf, moveShape, duplicateShape, positionPoints, positionStats,
  rangeStats, spanText, cleanShapeText, isFavTools, isTool, FAV_TOOLS_MAX, SHAPES_PER_SYMBOL, type Shape, type ShapeKind,
} from '../lib/terminal/shapes.ts';
import { isRailLast } from '../lib/terminal/tool-menu.ts';
import { isSaved } from '../lib/terminal/config.ts';
import type { Drawing } from '../lib/terminal/drawings.ts';

const T = Date.UTC(2026, 11, 14, 10, 0);
const M = 60_000;
const ptsFor = (k: ShapeKind) => {
  const need = toolDef(k).points;
  const n = toolDef(k).stores ?? (typeof need === 'number' ? need : 3);
  return Array.from({ length: n }, (_, i) => ({ t: T + i * M, p: 100 + i }));
};
const make = (k: ShapeKind, extra: Partial<Shape> = {}) => newShape(k, ptsFor(k), `id${k.replace(/[^a-z]/g, '')}`, k === 'emoji' ? { emoji: '🚀', ...extra } : k === 'icon' ? { icon: 'star', ...extra } : k === 'image' ? { img: 'pic-test', ...extra } : extra);

test('shapes: every tool makes a shape that passes the check', () => {
  assert.ok(SHAPE_TOOLS.length >= 55);
  assert.equal(new Set(SHAPE_TOOLS.map((d) => d.id)).size, SHAPE_TOOLS.length);
  for (const d of SHAPE_TOOLS) assert.ok(isShape(make(d.id)), d.id);
});

test('shapes: wrong point counts, bad numbers and unknown kinds fail', () => {
  const trend = make('trend');
  assert.equal(isShape({ ...trend, pts: trend.pts.slice(0, 1) }), false);
  assert.equal(isShape({ ...trend, pts: [...trend.pts, { t: T, p: 1 }] }), false);
  assert.equal(isShape({ ...trend, pts: [{ t: T, p: Number.NaN }, { t: T, p: 1 }] }), false);
  assert.equal(isShape({ ...trend, pts: [{ t: -5, p: 1 }, { t: T, p: 1 }] }), false);
  assert.equal(isShape({ ...trend, pts: [{ t: T, p: 1, x: 1 }, { t: T, p: 1 }] }), false);
  assert.equal(isShape({ ...trend, kind: 'script' }), false);
  assert.equal(isShape({ ...make('brush'), pts: Array.from({ length: 301 }, (_, i) => ({ t: T + i, p: 1 })) }), false);
  assert.equal(isShape({ ...make('polyline'), pts: Array.from({ length: 41 }, (_, i) => ({ t: T + i, p: 1 })) }), false);
});

test('shapes: style values are limited to the offered choices (abuse)', () => {
  const s = make('rect');
  assert.equal(isShape({ ...s, color: 'red' }), false);
  assert.equal(isShape({ ...s, color: 'url(javascript:alert(1))' }), false);
  assert.equal(isShape({ ...s, color: '#2962ff' }), false); // only the palette's exact spelling
  assert.equal(isShape({ ...s, width: 9 }), false);
  assert.equal(isShape({ ...s, dash: 'wavy' }), false);
  assert.equal(isShape({ ...s, fill: 'yes' }), false);
  assert.equal(isShape({ ...s, onclick: 'x' }), false);
  assert.equal(isShape({ ...s, id: '<img src=x>' }), false);
  assert.equal(isShape({ ...s, id: 'a'.repeat(41) }), false);
  assert.equal(isShape({ ...make('emoji'), emoji: '💣💣' }), false);
  assert.equal(isShape({ ...make('emoji'), emoji: undefined }), false);
  assert.equal(isShape({ ...make('text'), size: 300 }), false);
  assert.equal(isShape({ ...make('anchored'), at: { x: 2, y: 0.5 } }), false);
  assert.equal(isShape({ ...s, locked: 'true' }), false);
});

test('shapes: note text is plain, short and free of hidden characters', () => {
  assert.equal(cleanShapeText('  Entry here \r\n second '), 'Entry here \n second');
  assert.equal(cleanShapeText('x'.repeat(201)), null);
  assert.equal(cleanShapeText('safe‮evil'), null); // right-to-left override
  assert.equal(cleanShapeText('a\u0000b'), null);
  assert.equal(cleanShapeText('1\n2\n3\n4\n5\n6\n7\n8\n9'), null);
  assert.equal(cleanShapeText(42), null);
  assert.ok(isShape(make('text', { text: '<script>alert(1)</script>' }))); // shown as text by React, never as HTML
  assert.equal(isShape(make('text', { text: 'bad⁦' })), false);
});

test('shapes: drawings saved before version 2 are still read and converted', () => {
  const old: Drawing[] = [
    { kind: 'h', price: 1.1 },
    { kind: 't', t1: T, p1: 1, t2: T + M, p2: 2 },
    { kind: 'fib', t1: T, p1: 1, t2: T + M, p2: 2 },
    { kind: 'rect', t1: T, p1: 1, t2: T + M, p2: 2 },
    { kind: 'path', style: 'pattern', pts: ptsFor('xabcd') },
    { kind: 'path', style: 'pattern', pts: ptsFor('trend') },
    { kind: 'path', style: 'brush', pts: ptsFor('trend') },
    { kind: 'text', t: T, p: 1, text: 'Hi' },
    { kind: 'emoji', t: T, p: 1, emoji: '🚀' },
  ];
  assert.ok(old.every(isAnyDrawing));
  const all = shapesOf(old);
  assert.deepEqual(all.map((s) => s.kind), ['hline', 'trend', 'fib', 'rect', 'xabcd', 'polyline', 'brush', 'text', 'emoji']);
  assert.ok(all.every(isShape));
  assert.equal(new Set(all.map((s) => s.id)).size, all.length);
  assert.equal(shapeOf(make('circle'), 0).kind, 'circle'); // shapes pass through unchanged
  assert.ok(isShapeMap({ EURUSD: [...old, make('gannfan')] }));
});

test('shapes: the stored map rejects odd keys, too many drawings and bad entries', () => {
  assert.equal(isShapeMap({ 'eur/usd': [] }), false);
  assert.equal(isShapeMap({ EURUSD: Array.from({ length: SHAPES_PER_SYMBOL + 1 }, () => make('hline')) }), false);
  assert.equal(isShapeMap({ EURUSD: [{ kind: 'trend' }] }), false);
  assert.equal(isShapeMap([]), false);
  assert.equal(isShapeMap(Object.fromEntries(Array.from({ length: 61 }, (_, i) => [`SYM${String(i).padStart(3, '0')}`, []]))), false);
});

test('shapes: moving and cloning keep the shape valid', () => {
  const s = make('channel');
  const m = moveShape(s, 5 * M, 2);
  assert.deepEqual(m.pts.map((q) => q.p), s.pts.map((q) => q.p + 2));
  assert.deepEqual(m.pts.map((q) => q.t), s.pts.map((q) => q.t + 5 * M));
  const h = moveShape(make('hline'), 99 * M, 1);
  assert.equal(h.pts[0]!.t, make('hline').pts[0]!.t); // a horizontal line ignores time
  const c = duplicateShape({ ...s, locked: true }, 'copyid1', M, 1);
  assert.equal(c.id, 'copyid1');
  assert.equal(c.locked, undefined); // a clone is not locked
  assert.ok(isShape(c));
  assert.equal(moveShape(make('trend'), -10 * T, 0).pts[0]!.t, 1); // never before the epoch
});

test('shapes: long and short positions show target, stop and reward to risk', () => {
  const long = newShape('long', positionPoints({ t: T, p: 100 }, 'long', M), 'pos1');
  assert.ok(isShape(long));
  assert.equal(long.pts[1]!.p, 102);
  assert.equal(long.pts[2]!.p, 99);
  assert.equal(long.pts[1]!.t, T + 20 * M);
  assert.deepEqual(positionStats(long, 2), { target: '2.00', stop: '1.00', tPct: '2.00%', sPct: '1.00%', ratio: '2.00' });
  const short = newShape('short', positionPoints({ t: T, p: 100 }, 'short', M), 'pos2');
  assert.ok(short.pts[1]!.p < 100 && short.pts[2]!.p > 100);
  assert.equal(positionStats({ ...long, pts: [long.pts[0]!, long.pts[1]!, { t: T, p: 100 }] }, 2).ratio, '—'); // no risk, no ratio
});

test('shapes: range text', () => {
  assert.deepEqual(rangeStats({ t: T, p: 100 }, { t: T + M, p: 105 }, 2, 12), { diff: '+5.00', pct: '+5.00%', bars: 12 });
  assert.deepEqual(rangeStats({ t: T, p: 100 }, { t: T + M, p: 95 }, 1, 3), { diff: '-5.0', pct: '-5.00%', bars: 3 });
  assert.equal(rangeStats({ t: T, p: 0 }, { t: T, p: 1 }, 0, 0).pct, '+0.00%');
  assert.equal(spanText(45 * M), '45m');
  assert.equal(spanText(150 * M), '2h 30m');
  assert.equal(spanText(3 * 1440 * M + 4 * 60 * M), '3d 4h');
});

test('shapes: favourite tools and last tool per group are checked', () => {
  assert.ok(isFavTools(['trend', 'fib']));
  assert.equal(isFavTools(['trend', 'trend']), false);
  assert.equal(isFavTools(['nope']), false);
  assert.equal(isFavTools(SHAPE_TOOLS.slice(0, FAV_TOOLS_MAX + 1).map((d) => d.id)), false);
  assert.ok(isRailLast({ lines: 'ray', fib: 'fibfan' }));
  assert.equal(isRailLast({ lines: 'fib' }), false); // a tool from another group
  assert.equal(isRailLast({ hack: 'trend' }), false);
  assert.ok(isTool('cross') && isTool('measure') && isTool('gannbox'));
  assert.equal(isTool('t'), false);
});

test('saved charts keep old and new drawings', () => {
  const base = { id: 'abc123', name: 'EURUSD 1m', symbol: 'EURUSD', tf: 1, type: 'candles', indicators: [], at: T };
  assert.ok(isSaved({ ...base, drawings: [{ kind: 'h', price: 1 }, make('fibspiral')] }));
  assert.equal(isSaved({ ...base, drawings: [{ ...make('rect'), color: 'expression(1)' }] }), false);
});
