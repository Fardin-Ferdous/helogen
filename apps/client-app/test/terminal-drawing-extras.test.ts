// Drawing settings, templates, copy and paste (owner's brief 2026-12-14): normal use and abuse of what is kept in
// the browser (bad levels, names, looks that do not fit a tool, oversized or foreign clipboards).
import test from 'node:test';
import assert from 'node:assert/strict';
import { newShape, isShape, cleanLevels, cleanName, levelsOf, isDrawingClip, pasteShapes, SHAPES_PER_SYMBOL, CLIP_MAX, type Shape } from '../lib/terminal/shapes.ts';
import { styleOf, applyStyle, isStyleFor, isTemplateStore, saveTemplate, removeTemplate, setDefault, EMPTY_TEMPLATES, TEMPLATES_PER_TOOL } from '../lib/terminal/drawing-templates.ts';

const T = 1_700_000_000_000, M = 60_000;
const trend = newShape('trend', [{ t: T, p: 100 }, { t: T + 5 * M, p: 110 }], 'tr-0001');
const fib = newShape('fib', [{ t: T, p: 100 }, { t: T + 5 * M, p: 110 }], 'fb-0001');

test('drawing settings: extend, stats, opacity, name are checked per tool', () => {
  assert.ok(isShape({ ...trend, extL: true, extR: false, stats: true, op: 0.5, name: 'Main trend' }));
  assert.equal(isShape({ ...fib, extL: true }), false); // only straight lines extend
  assert.equal(isShape({ ...fib, stats: true }), false);
  assert.equal(isShape({ ...trend, extR: 'yes' }), false);
  assert.equal(isShape({ ...trend, op: 0 }), false);
  assert.equal(isShape({ ...trend, op: 2 }), false);
  assert.equal(isShape({ ...trend, op: Number.NaN }), false);
  assert.equal(isShape({ ...trend, name: '' }), false);
  assert.equal(isShape({ ...trend, name: '<img src=x>' }), false);
  assert.equal(isShape({ ...trend, name: 'x'.repeat(41) }), false);
  assert.equal(isShape({ ...trend, name: 'two\nlines' }), false);
  assert.equal(cleanName('  Breakout  '), 'Breakout');
  assert.equal(cleanName('a\u0000b'), null);
});

test('drawing settings: own Fibonacci levels and colours', () => {
  assert.deepEqual(cleanLevels([0.5, 0, 1]), [0, 0.5, 1]);
  assert.equal(cleanLevels([]), null);
  assert.equal(cleanLevels([0, 0]), null); // repeats
  assert.equal(cleanLevels([0, 5000]), null); // out of range
  assert.equal(cleanLevels(Array.from({ length: 25 }, (_, i) => i)), null);
  assert.equal(cleanLevels([0, '1']), null);
  const own = { ...fib, lv: [0, 0.5, 1, 1.272], lvc: ['#089981', '#F23645', '#2962FF', '#FF9800'] };
  assert.ok(isShape(own));
  assert.deepEqual(levelsOf(own), [0, 0.5, 1, 1.272]);
  assert.deepEqual(levelsOf(fib), [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618, 2.618]);
  assert.equal(isShape({ ...own, lv: [1, 0.5, 0] }), false); // must be stored low to high
  assert.equal(isShape({ ...own, lvc: ['#089981'] }), false); // one colour per level
  assert.equal(isShape({ ...own, lvc: ['red', '#F23645', '#2962FF', '#FF9800'] }), false);
  assert.equal(isShape({ ...trend, lv: [0, 1] }), false); // not a level tool
  assert.equal(isShape({ ...newShape('fibfan', [{ t: T, p: 1 }, { t: T + M, p: 2 }], 'ff-0001'), lvc: ['#089981'] }), false);
});

test('drawing templates: save, apply, default, remove; abuse is refused', () => {
  const look = styleOf({ ...trend, color: '#F23645', width: 3, dash: 'dashed', extR: true, op: 0.75 });
  assert.equal(look.color, '#F23645');
  assert.equal((look as Record<string, unknown>).pts, undefined); // never the points
  let st = saveTemplate(EMPTY_TEMPLATES, 'trend', 'Red dashed', look)!;
  assert.ok(st && isTemplateStore(st));
  const applied = applyStyle(trend, st.named.trend![0]!.style);
  assert.equal(applied.color, '#F23645'); assert.equal(applied.extR, true); assert.deepEqual(applied.pts, trend.pts); assert.equal(applied.id, trend.id);
  // replacing by the same name keeps one
  st = saveTemplate(st, 'trend', 'Red dashed', { ...look, width: 1 })!;
  assert.equal(st.named.trend!.length, 1);
  // a look that does not fit the tool is refused (extend on a Fibonacci)
  assert.equal(saveTemplate(st, 'fib', 'bad', { extL: true }), null);
  assert.equal(isStyleFor('fib', { extL: true }), false);
  assert.equal(isStyleFor('trend', { pts: [] }), false);
  assert.equal(saveTemplate(st, 'trend', '', look), null);
  // full list
  let many = EMPTY_TEMPLATES;
  for (let i = 0; i < TEMPLATES_PER_TOOL; i++) many = saveTemplate(many, 'trend', `t${i}`, look)!;
  assert.equal(saveTemplate(many, 'trend', 'one more', look), null);
  // default look
  st = setDefault(st, 'trend', look);
  assert.ok(isTemplateStore(st));
  assert.equal(setDefault(st, 'trend', null).def.trend, undefined);
  st = removeTemplate(st, 'trend', 'Red dashed');
  assert.equal(st.named.trend, undefined);
  // stored values that were tampered with
  assert.equal(isTemplateStore({ named: { nope: [] }, def: {} }), false);
  assert.equal(isTemplateStore({ named: {}, def: { trend: { color: 'javascript:1' } } }), false);
  assert.equal(isTemplateStore({ named: { trend: [{ name: 'a', style: {} }, { name: 'a', style: {} }] }, def: {} }), false);
  assert.equal(isTemplateStore({ named: {}, def: {}, extra: 1 }), false);
  assert.equal(isTemplateStore([]), false);
  // a level look on another level tool keeps working only when it fits
  assert.ok(isStyleFor('fib', { lv: [0, 0.5, 1] }));
});

test('copy and paste: checked clipboard, new ids, limit per market', () => {
  const clip = { sym: 'ETHUSD', shapes: [trend, { ...fib, locked: true }] };
  assert.ok(isDrawingClip(clip));
  let n = 0;
  const ids = () => `pa-${String(++n).padStart(4, '0')}`;
  const same = pasteShapes(clip, 'ETHUSD', 0, ids, M);
  assert.equal(same.length, 2);
  assert.notEqual(same[0]!.id, trend.id);
  assert.equal(same[0]!.pts[0]!.t, T + 3 * M); // moved a little on the same market
  assert.equal(same[1]!.locked, undefined); // a pasted copy is never locked
  assert.ok(same.every(isShape));
  const other = pasteShapes(clip, 'XAUUSD', 0, ids, M);
  assert.equal(other[0]!.pts[0]!.t, T); // in place on another market
  assert.equal(pasteShapes(clip, 'ETHUSD', SHAPES_PER_SYMBOL - 1, ids, M).length, 1);
  assert.equal(pasteShapes(clip, 'ETHUSD', SHAPES_PER_SYMBOL, ids, M).length, 0);
  // abuse
  assert.equal(isDrawingClip({ sym: 'ETHUSD', shapes: [] }), false);
  assert.equal(isDrawingClip({ sym: '../x', shapes: [trend] }), false);
  assert.equal(isDrawingClip({ sym: 'ETHUSD', shapes: [{ ...trend, color: 'url(x)' }] }), false);
  assert.equal(isDrawingClip({ sym: 'ETHUSD', shapes: Array.from({ length: CLIP_MAX + 1 }, (): Shape => trend) }), false);
  assert.equal(isDrawingClip({ sym: 'ETHUSD', shapes: [trend], more: 1 }), false);
});

test('AI auto-draw: levels and trend lines from the bars only (abuse: too few bars, flat prices)', async () => {
  const { autoDraw, swings } = await import('../lib/terminal/auto-draw.ts');
  // a market swinging between 100 and 110, a little higher each swing
  const bars = Array.from({ length: 120 }, (_, i) => {
    const c = 105 + 5 * Math.sin(i / 4) + i * 0.01;
    return { t: T + i * M, o: c - 0.2, h: c + 0.5, l: c - 0.5, c, v: 0 };
  });
  const sw = swings(bars);
  assert.ok(sw.hi.length >= 3 && sw.lo.length >= 3);
  const lines = autoDraw(bars);
  assert.ok(lines.some((l) => l.role === 'support') && lines.some((l) => l.role === 'resistance'));
  const last = bars[bars.length - 1]!.c;
  assert.ok(lines.filter((l) => l.role === 'support').every((l) => l.pts[0]!.p < last));
  assert.ok(lines.filter((l) => l.role === 'resistance').every((l) => l.pts[0]!.p > last));
  assert.ok(lines.every((l) => l.pts.every((q) => Number.isFinite(q.p) && q.t >= T)));
  assert.ok(lines.filter((l) => l.kind === 'hray').length <= 4);
  assert.deepEqual(autoDraw(bars.slice(0, 5)), []);
  assert.deepEqual(autoDraw(bars.map((b) => ({ ...b, o: 1, h: 1, l: 1, c: 1 }))), []);
  assert.deepEqual(autoDraw([]), []);
});
