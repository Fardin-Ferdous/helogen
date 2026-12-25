// Axis drag scaling: direction, centre kept, clamps, and wild input (abuse) never breaks the range.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scalePrice, scaleTime } from '../app/_chart/axis-scale.ts';

test('price scale drag: down squeezes, up stretches, the middle stays', () => {
  const down = scalePrice({ lo: 100, hi: 200 }, 100)!, up = scalePrice({ lo: 100, hi: 200 }, -100)!;
  assert.ok(down.hi - down.lo > 100);
  assert.ok(up.hi - up.lo < 100);
  assert.equal((down.lo + down.hi) / 2, 150);
  assert.equal((up.lo + up.hi) / 2, 150);
});

test('price scale drag: wild input never gives an empty, upside-down or infinite range (abuse)', () => {
  for (const dy of [1e9, -1e9, Infinity, -Infinity, NaN]) {
    const r = scalePrice({ lo: 100, hi: 200 }, dy);
    if (r) { assert.ok(r.hi > r.lo); assert.ok(Number.isFinite(r.lo) && Number.isFinite(r.hi)); }
  }
  assert.equal(scalePrice({ lo: 5, hi: 5 }, 10), null);
  assert.equal(scalePrice({ lo: 6, hi: 5 }, 10), null);
  assert.equal(scalePrice({ lo: NaN, hi: 5 }, 10), null);
});

test('time scale drag: right shows fewer bars, left more, always within limits (abuse)', () => {
  assert.ok(scaleTime(80, 100, 10, 2000) < 80);
  assert.ok(scaleTime(80, -100, 10, 2000) > 80);
  assert.equal(scaleTime(80, 1e9, 10, 2000), 10);
  assert.equal(scaleTime(80, -1e9, 10, 2000), 2000);
  assert.equal(scaleTime(80, NaN, 10, 2000), 80);
  assert.equal(scaleTime(NaN, 10, 10, 2000), 10);
  assert.equal(scaleTime(-5, 10, 10, 2000), 10);
});
