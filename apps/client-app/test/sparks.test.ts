import { test } from 'node:test';
import assert from 'node:assert/strict';
import { joinCloses, sparkPath, sparkTrend } from '../lib/sparks.ts';

test('live charts: saved and live minutes joined, live wins, newest kept, oldest first', () => {
  const stored = [{ t: 60_000, c: 10 }, { t: 120_000, c: 11 }, { t: 180_000, c: 12 }];
  const live = [{ t: 180_000, c: 13 }, { t: 240_000, c: 14 }];
  assert.deepEqual(joinCloses(stored, live), [10, 11, 13, 14]);
  assert.deepEqual(joinCloses(stored, live, 2), [13, 14]);
  assert.equal(sparkTrend([10, 14]), 'up'); assert.equal(sparkTrend([14, 10]), 'down'); assert.equal(sparkTrend([5]), 'flat');
});

test('live charts abuse: broken points are dropped, one point draws nothing, a flat line stays in the middle', () => {
  assert.deepEqual(joinCloses([{ t: 1.5, c: 3 }, { t: 60_000, c: Number.NaN }, { t: 120_000, c: -1 }, { t: 180_000, c: 7 }], []), [7]);
  assert.equal(sparkPath([7]), null);
  assert.equal(sparkPath([]), null);
  assert.equal(sparkPath([5, 5, 5], 10, 10, 0), 'M0.0 5.0L5.0 5.0L10.0 5.0');
  const p = sparkPath([1, 3, 2], 100, 20, 0)!;
  assert.match(p, /^M0\.0 20\.0L50\.0 0\.0L100\.0 10\.0$/);
});
