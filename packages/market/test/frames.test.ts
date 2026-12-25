import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FRAMES, MONTH, isFrame, frameStart, nextFrameStart, frameLabel, groupFrames, applyTick, mergeFresh, prependOlder } from '../src/frames.ts';

const T = (s: string) => Date.parse(s);

test('frames: the owner list, labels, and only known frames', () => {
  assert.deepEqual(FRAMES.map(frameLabel), ['1m', '2m', '3m', '5m', '10m', '15m', '30m', '45m', '1h', '2h', '3h', '4h', '6h', '8h', '12h', '1D', '2D', '3D', '1W', '2W', '1M', '3M', '6M', '12M']);
  assert.equal(isFrame(45), true); assert.equal(isFrame(7), false); assert.equal(isFrame('45'), false); assert.equal(isFrame(NaN), false);
});

test('frames: bar starts follow UTC, Monday weeks and calendar months', () => {
  assert.equal(frameStart(240, T('2026-12-14T07:59:59Z')), T('2026-12-14T04:00:00Z'));
  assert.equal(frameStart(45, T('2026-12-14T00:50:00Z')), Math.floor(T('2026-12-14T00:50:00Z') / 2_700_000) * 2_700_000);
  assert.equal(frameStart(10_080, T('2026-12-13T23:00:00Z')), T('2026-12-07T00:00:00Z')); // Sunday → the Monday before
  assert.equal(new Date(frameStart(20_160, T('2026-12-14T12:00:00Z'))).getUTCDay(), 1);
  assert.equal(frameStart(MONTH, T('2026-12-14T12:00:00Z')), T('2026-12-01T00:00:00Z'));
  assert.equal(frameStart(3 * MONTH, T('2026-12-14T12:00:00Z')), T('2026-10-01T00:00:00Z'));
  assert.equal(frameStart(12 * MONTH, T('2026-12-14T12:00:00Z')), T('2026-01-01T00:00:00Z'));
  assert.equal(nextFrameStart(MONTH, T('2026-12-01T00:00:00Z')), T('2027-01-01T00:00:00Z'));
  assert.equal(nextFrameStart(60, T('2026-12-14T03:00:00Z')), T('2026-12-14T04:00:00Z'));
});

test('frames: grouping keeps first open, extremes, last close and summed volume', () => {
  const m = (min: number, o: number, h: number, l: number, c: number) => ({ t: T('2026-12-14T00:00:00Z') + min * 60_000, o, h, l, c, v: 1 });
  const g = groupFrames([m(0, 10, 12, 9, 11), m(1, 11, 15, 10, 14), m(2, 14, 14, 8, 9), m(3, 9, 10, 9, 10)], 3);
  assert.deepEqual(g.map((b) => [b.o, b.h, b.l, b.c, b.v]), [[10, 15, 8, 9, 3], [9, 10, 9, 10, 1]]);
  // Out-of-order input never rewrites an earlier bar.
  assert.equal(groupFrames([m(3, 9, 10, 9, 10), m(0, 1, 1, 1, 1)], 3).length, 1);
});

test('frames: a live price updates the newest bar, starts the next, and never rewrites history', () => {
  const t0 = T('2026-12-14T10:00:00Z');
  const bars = [{ t: t0, o: 100, h: 105, l: 99, c: 101 }];
  assert.deepEqual(applyTick(bars, 60, t0 + 30 * 60_000, 107)!.at(-1), { t: t0, o: 100, h: 107, l: 99, c: 107 });
  assert.deepEqual(applyTick(bars, 60, t0 + 61 * 60_000, 98)!.at(-1), { t: t0 + 3_600_000, o: 98, h: 98, l: 98, c: 98, v: 0 });
  assert.equal(applyTick(bars, 60, t0 - 1, 50), null); // late quote
  assert.equal(applyTick(bars, 60, t0 + 1, 101), null); // nothing changed: same array kept
  assert.equal(applyTick(bars, 60, t0 + 1, 0), null);
  assert.equal(applyTick(bars, 60, NaN, 100), null);
  assert.equal(bars[0]!.c, 101); // input untouched
});

test('frames: fresh bars replace from their first time on; older pages go in front without repeats', () => {
  const b = (t: number, c = t) => ({ t, o: c, h: c, l: c, c });
  assert.deepEqual(mergeFresh([b(1), b(2), b(3)], [b(3, 30), b(4)]).map((x) => x.c), [1, 2, 30, 4]);
  assert.deepEqual(mergeFresh([b(1), b(2)], []).map((x) => x.t), [1, 2]);
  assert.deepEqual(prependOlder([b(0), b(1), b(2)], [b(2, 20), b(3)]).map((x) => x.c), [0, 1, 20, 3]);
  assert.equal(prependOlder([b(0)], [b(1), b(2)], 2).length, 2);
});
