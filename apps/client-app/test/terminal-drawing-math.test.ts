import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SHAPE_TOOLS, newShape, isShape, barsIn, regression, positionSize, positionOutcome, forecastOutcome, anchoredVwap, volumeProfile, ghostCandles, expandPoints,
  type OhlcBar, type ShapeKind,
} from '../lib/terminal/shapes.ts';

const H = 3_600_000;
const bar = (i: number, c: number, v = 0): OhlcBar => ({ t: 1_700_000_000_000 + i * H, o: c, h: c + 1, l: c - 1, c, v });

test('drawing maths: bars between two times, either order, edges included', () => {
  const bars = Array.from({ length: 10 }, (_, i) => bar(i, 100 + i));
  assert.equal(barsIn(bars, bars[2]!.t, bars[5]!.t).length, 4);
  assert.equal(barsIn(bars, bars[5]!.t, bars[2]!.t).length, 4);
  assert.equal(barsIn(bars, 0, 1).length, 0);
  assert.equal(barsIn([], 0, Infinity).length, 0);
});

test('drawing maths: regression trend fits the closes and measures the spread', () => {
  const line = Array.from({ length: 20 }, (_, i) => bar(i, 50 + 2 * i));
  const r = regression(line, line[0]!.t, line[19]!.t)!;
  assert.equal(r.n, 20);
  assert.ok(Math.abs(r.p0 - 50) < 1e-9 && Math.abs(r.p1 - 88) < 1e-9);
  assert.ok(r.sd < 1e-9); // a straight line has no spread
  const zig = Array.from({ length: 20 }, (_, i) => bar(i, 100 + (i % 2 ? 1 : -1)));
  const z = regression(zig, zig[0]!.t, zig[19]!.t)!;
  assert.ok(Math.abs(z.sd - 1) < 0.01);
  // abuse: too few bars, flat prices, no bars in range
  assert.equal(regression(line, line[3]!.t, line[3]!.t), null);
  assert.equal(regression([], 0, 1), null);
  const flat = Array.from({ length: 5 }, (_, i) => bar(i, 7));
  const f = regression(flat, flat[0]!.t, flat[4]!.t)!;
  assert.equal(f.p0, 7); assert.equal(f.p1, 7); assert.equal(f.sd, 0);
});

test('drawing maths: every tool makes a shape that passes the storage check', () => {
  for (const d of SHAPE_TOOLS) {
    const n = typeof d.points === 'number' ? ('stores' in d && d.stores ? d.stores : d.points) : 3;
    const pts = Array.from({ length: n }, (_, i) => ({ t: 1_700_000_000_000 + i * H, p: 100 + i }));
    const sh = newShape(d.id as ShapeKind, pts, `id-${d.id}`.replace(/_/g, '-'), d.id === 'emoji' ? { emoji: '👍' } : d.id === 'icon' ? { icon: 'star' } : d.id === 'image' ? { img: 'pic-1234' } : {});
    assert.ok(isShape(sh), `${d.id} is not a valid stored shape`);
    // abuse: wrong number of points is refused
    if (typeof d.points === 'number') assert.equal(isShape({ ...sh, pts: [...pts, pts[0]!] }), false, `${d.id} accepted an extra point`);
  }
});

test('drawing maths: long/short size and what the real bars did', () => {
  const T0 = 1_700_000_000_000;
  const long = newShape('long', [{ t: T0, p: 100 }, { t: T0 + 10 * H, p: 110 }, { t: T0 + 10 * H, p: 95 }], 'pos1', { acct: 10_000, risk: 2 });
  const sz = positionSize(long);
  assert.equal(sz.riskAmt, 200); assert.equal(sz.qty, 40); assert.equal(sz.rewardAmt, 400);
  const up = Array.from({ length: 12 }, (_, i) => ({ t: T0 + i * H, o: 100 + i, h: 101 + i, l: 99 + i, c: 100 + i, v: 1 }));
  assert.equal(positionOutcome(long, up).state, 'target');
  const down = Array.from({ length: 12 }, (_, i) => ({ t: T0 + i * H, o: 100 - i, h: 101 - i, l: 99 - i, c: 100 - i, v: 1 }));
  assert.equal(positionOutcome(long, down).state, 'stop');
  // a bar touching both: the stop counts (careful reading)
  const both = [{ t: T0, o: 100, h: 111, l: 94, c: 100, v: 1 }];
  assert.equal(positionOutcome(long, both).state, 'stop');
  const flat = [{ t: T0, o: 100, h: 101, l: 99, c: 100.5, v: 1 }];
  const o = positionOutcome(long, flat);
  assert.equal(o.state, 'open'); assert.equal(o.pnl, 0.5);
  assert.equal(positionOutcome(long, []).state, 'waiting');
  const short = { ...long, kind: 'short' as const, pts: [{ t: T0, p: 100 }, { t: T0 + 10 * H, p: 90 }, { t: T0 + 10 * H, p: 105 }] };
  assert.equal(positionOutcome(short, down).state, 'target');
  assert.equal(positionOutcome(short, up).state, 'stop');
  // abuse: stored values outside the limits are refused
  assert.equal(isShape({ ...long, acct: -1 }), false);
  assert.equal(isShape({ ...long, risk: 500 }), false);
  assert.equal(isShape({ ...long, acct: Infinity }), false);
  assert.equal(isShape({ ...newShape('trend', [{ t: T0, p: 1 }, { t: T0 + H, p: 2 }], 'tr1'), acct: 5 }), false);
  assert.ok(isShape(long));
});

test('drawing maths: forecast, VWAP, volume profile, ghost feed, bars pattern points', () => {
  const T0 = 1_700_000_000_000;
  const bars = Array.from({ length: 10 }, (_, i) => ({ t: T0 + i * H, o: 100 + i, h: 101 + i, l: 99 + i, c: 100 + i, v: 10 }));
  assert.equal(forecastOutcome({ t: T0, p: 100 }, { t: T0 + 5 * H, p: 104 }, bars), 'success');
  assert.equal(forecastOutcome({ t: T0, p: 100 }, { t: T0 + 5 * H, p: 120 }, bars), 'failure');
  assert.equal(forecastOutcome({ t: T0, p: 100 }, { t: T0 + 50 * H, p: 120 }, bars), 'waiting');
  const vw = anchoredVwap(bars, bars[2]!.t);
  assert.equal(vw.length, 8);
  assert.equal(vw[0]!.v, 102);
  assert.ok(Math.abs(vw[1]!.v! - 102.5) < 1e-9);
  assert.ok(anchoredVwap(bars.map((b) => ({ ...b, v: 0 })), T0).every((q) => q.v === null)); // forex: no volume
  const vp = volumeProfile(bars, T0, T0 + 9 * H, 10)!;
  assert.ok(Math.abs(vp.up.reduce((a, b) => a + b, 0) + vp.down.reduce((a, b) => a + b, 0) - 100) < 1e-6); // all volume placed
  assert.ok(vp.vaLo <= vp.poc && vp.poc <= vp.vaHi);
  assert.equal(volumeProfile(bars.map((b) => ({ ...b, v: 0 })), T0, T0 + 9 * H), null);
  assert.equal(volumeProfile([], 0, 1), null);
  const g = ghostCandles([{ t: T0, p: 100 }, { t: T0 + 4 * H, p: 104 }], () => 4);
  assert.equal(g.length, 4); assert.equal(g[0]!.o, 100); assert.equal(g[3]!.c, 104);
  assert.ok(g.every((q) => q.h >= Math.max(q.o, q.c) && q.l <= Math.min(q.o, q.c)));
  assert.equal(ghostCandles([{ t: T0, p: 1 }, { t: T0 + H, p: 2 }], () => 1e9).length, 60); // capped
  const bp = expandPoints('barspattern', [{ t: T0, p: 100 }, { t: T0 + 5 * H, p: 105 }], H);
  assert.equal(bp.length, 3); assert.equal(bp[2]!.t, T0 + 6 * H);
  assert.equal(expandPoints('long', [{ t: T0, p: 100 }], H).length, 3);
  const lp = expandPoints('long', [{ t: T0, p: 100 }], H, 50); // visible range 50: target +6, stop -3
  assert.equal(lp[1]!.p, 106); assert.equal(lp[2]!.p, 97);
  const sp = expandPoints('short', [{ t: T0, p: 1 }], H, 50); // a stop below 0 is impossible: falls back to percent
  assert.ok(sp.every((q) => q.p > 0));
});

test('drawing maths: icons and pictures are checked (abuse: unknown icon, SVG or script pictures, huge pictures)', async () => {
  const { isImageData, isImageStore, keepUsed, fitSize, IMAGE_MAX_CHARS, IMAGES_MAX } = await import('../lib/terminal/chart-images.ts');
  const { isChartIcon } = await import('../lib/terminal/chart-icons.ts');
  const T0 = 1_700_000_000_000;
  const icon = newShape('icon', [{ t: T0, p: 1 }], 'ic-1', { icon: 'star' });
  assert.ok(isShape(icon));
  assert.equal(isShape({ ...icon, icon: 'constructor' }), false);
  assert.equal(isShape({ ...icon, icon: undefined }), false);
  assert.equal(isShape({ ...newShape('trend', [{ t: T0, p: 1 }, { t: T0 + H, p: 2 }], 'tr-1'), icon: 'star' }), false);
  assert.equal(isChartIcon('__proto__'), false);
  const img = newShape('image', [{ t: T0, p: 1 }, { t: T0 + H, p: 2 }], 'im-1', { img: 'pic-1234' });
  assert.ok(isShape(img));
  assert.equal(isShape({ ...img, img: '../x' }), false);
  assert.equal(isShape({ ...img, img: undefined }), false);
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  assert.ok(isImageData(png));
  assert.equal(isImageData('data:image/svg+xml;base64,PHN2Zz4='), false); // SVG can carry script
  assert.equal(isImageData('javascript:alert(1)'), false);
  assert.equal(isImageData('data:image/png;base64,abc"onerror="x'), false);
  assert.equal(isImageData('data:image/png;base64,' + 'A'.repeat(IMAGE_MAX_CHARS)), false);
  assert.ok(isImageStore({ 'pic-1234': png }));
  assert.equal(isImageStore({ 'bad id!': png }), false);
  assert.equal(isImageStore(Object.fromEntries(Array.from({ length: IMAGES_MAX + 1 }, (_, i) => [`pic-${1000 + i}`, png]))), false);
  assert.deepEqual(keepUsed({ 'pic-1234': png, 'pic-9999': png }, new Set(['pic-1234'])), { 'pic-1234': png });
  assert.deepEqual(fitSize(1280, 640), { w: 640, h: 320 });
  assert.deepEqual(fitSize(100, 50), { w: 100, h: 50 });
  assert.deepEqual(fitSize(0, 50), { w: 0, h: 0 });
});
