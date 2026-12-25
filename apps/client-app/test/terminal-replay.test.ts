// Bar replay and position colours (owner's brief 2026-12-14). Abuse: odd dates, future dates, bad colours on other tools.
import test from 'node:test';
import assert from 'node:assert/strict';
import { barsUpTo, replayStep, localInputToMs } from '../lib/terminal/replay.ts';
import { newShape, isShape } from '../lib/terminal/shapes.ts';

const bars = [100, 200, 300, 400, 500].map((t) => ({ t }));

test('replay: bars up to a time', () => {
  assert.equal(barsUpTo(bars, 50), 0);
  assert.equal(barsUpTo(bars, 100), 1);
  assert.equal(barsUpTo(bars, 250), 2);
  assert.equal(barsUpTo(bars, 500), 5);
  assert.equal(barsUpTo(bars, 9e15), 5);
  assert.equal(barsUpTo([], 100), 0);
});

test('replay: forward one bar, stop at the newest, any timeframe', () => {
  assert.deepEqual(replayStep({ endT: 200, playing: true }, bars), { endT: 300, playing: true });
  assert.deepEqual(replayStep({ endT: 250, playing: true }, bars), { endT: 300, playing: true }); // time from another frame
  assert.deepEqual(replayStep({ endT: 500, playing: true }, bars), { endT: 500, playing: false });
  assert.deepEqual(replayStep({ endT: null, playing: true }, bars), { endT: null, playing: false });
});

test('replay: dates typed by the customer', () => {
  const now = new Date('2026-12-15T10:00').getTime();
  assert.equal(localInputToMs('2026-12-14T09:30', now), new Date('2026-12-14T09:30').getTime());
  assert.equal(localInputToMs('2026-12-16T09:30', now), null); // future
  assert.equal(localInputToMs('1980-01-01T00:00', now), null);
  assert.equal(localInputToMs('2026-13-40T99:99', now), null);
  assert.equal(localInputToMs('', now), null);
  assert.equal(localInputToMs('2026-12-14T09:30<script>', now), null);
});

test('positions: target and stop colours only on long/short, only real colours', () => {
  const pts = [{ t: 1, p: 10 }, { t: 2, p: 12 }, { t: 2, p: 9 }];
  const long = newShape('long', pts, 'pos-0001');
  assert.ok(isShape({ ...long, tpc: '#9C27B0', slc: '#F23645' }));
  assert.equal(isShape({ ...long, tpc: 'red' }), false);
  assert.equal(isShape({ ...long, slc: '#12345' }), false);
  assert.equal(isShape({ ...long, tpc: 'url(javascript:alert(1))' }), false);
  const trend = newShape('trend', [{ t: 1, p: 1 }, { t: 2, p: 2 }], 'tr-0001');
  assert.equal(isShape({ ...trend, tpc: '#9C27B0' }), false);
  assert.ok(isShape({ ...long, text: 'Breakout', textColor: '#FFFFFF', size: 16 }));
  assert.equal(isShape({ ...long, size: 99 }), false);
});
