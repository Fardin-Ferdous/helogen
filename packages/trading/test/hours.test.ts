/**
 * Market hours maths for the terminal: open/closed at a moment, the next change ("opens in 04h 50m"), closed spans
 * for the chart's session shading, and the browser-side check of what the server sent (hostile shapes refused).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openAt, nextChange, closedSpans, untilText, isMarketHours, holidayAt, WEEK_MIN, type MarketHours } from '../src/hours.ts';

const ms = (iso: string) => Date.parse(iso);
// Forex style: Sun 22:00 to Fri 22:00 UTC, with a daily break 21:00-22:00 Mon-Thu.
const day = 1440;
const fx: MarketHours = {
  on: true,
  windows: [[0 * day + 22 * 60, 1 * day + 21 * 60], [1 * day + 22 * 60, 2 * day + 21 * 60], [2 * day + 22 * 60, 3 * day + 21 * 60],
    [3 * day + 22 * 60, 4 * day + 21 * 60], [4 * day + 22 * 60, 5 * day + 22 * 60]],
  holidays: [{ day: '2026-12-25', name: 'Christmas' }],
};

test('open and closed at a moment, holidays close the whole day', () => {
  assert.equal(openAt(fx, ms('2026-12-14T10:00:00Z')), true); // Monday
  assert.equal(openAt(fx, ms('2026-12-14T21:30:00Z')), false); // Monday daily break
  assert.equal(openAt(fx, ms('2026-12-12T12:00:00Z')), false); // Saturday
  assert.equal(openAt(fx, ms('2026-12-25T12:00:00Z')), false); // holiday (Friday)
  assert.deepEqual(holidayAt(fx, ms('2026-12-25T12:00:00Z')), { day: '2026-12-25', name: 'Christmas' });
  assert.equal(openAt({ ...fx, on: false }, ms('2026-12-12T12:00:00Z')), true, 'hours off = always open');
});

test('next change: break ends, weekend ends, holiday ends', () => {
  assert.equal(nextChange(fx, ms('2026-12-14T21:30:00Z')), ms('2026-12-14T22:00:00Z'));
  assert.equal(nextChange(fx, ms('2026-12-14T10:00:00Z')), ms('2026-12-14T21:00:00Z'));
  assert.equal(nextChange(fx, ms('2026-12-12T12:00:00Z')), ms('2026-12-13T22:00:00Z'));
  assert.equal(nextChange(fx, ms('2026-12-25T03:00:00Z')), ms('2026-12-27T22:00:00Z'), 'holiday Friday runs into the weekend');
  assert.equal(nextChange({ on: true, windows: [[0, WEEK_MIN]], holidays: [] }, Date.now()), null, '24/7 never changes');
  assert.equal(nextChange({ ...fx, on: false }, Date.now()), null);
});

test('closed spans cover breaks and weekends only', () => {
  const s = closedSpans(fx, ms('2026-12-14T20:00:00Z'), ms('2026-12-15T23:00:00Z'));
  assert.deepEqual(s, [[ms('2026-12-14T21:00:00Z'), ms('2026-12-14T22:00:00Z')], [ms('2026-12-15T21:00:00Z'), ms('2026-12-15T22:00:00Z')]]);
  const w = closedSpans(fx, ms('2026-12-11T20:00:00Z'), ms('2026-12-14T00:00:00Z'));
  assert.deepEqual(w, [[ms('2026-12-11T22:00:00Z'), ms('2026-12-13T22:00:00Z')]]);
  assert.deepEqual(closedSpans(fx, 10, 5), [], 'empty range');
  assert.deepEqual(closedSpans({ ...fx, on: false }, 0, ms('2026-12-20T00:00:00Z')), []);
});

test('until text', () => {
  assert.equal(untilText(0, (4 * 60 + 50) * 60_000), '04h 50m');
  assert.equal(untilText(0, (2 * 1440 + 3 * 60) * 60_000), '2d 03h');
  assert.equal(untilText(100, 0), '00h 00m');
});

test('network shape check refuses hostile or broken data', () => {
  assert.equal(isMarketHours(fx), true);
  assert.equal(isMarketHours(null), false);
  assert.equal(isMarketHours({ on: 'yes', windows: [], holidays: [] }), false);
  assert.equal(isMarketHours({ on: true, windows: [[5, 2]], holidays: [] }), false, 'end before start');
  assert.equal(isMarketHours({ on: true, windows: [[0, WEEK_MIN + 1]], holidays: [] }), false);
  assert.equal(isMarketHours({ on: true, windows: [], holidays: [{ day: '<img>', name: 'x' }] }), false);
  assert.equal(isMarketHours({ on: true, windows: [], holidays: [{ day: '2026-01-01', name: 'x'.repeat(81) }] }), false);
  assert.equal(isMarketHours({ on: true, windows: Array.from({ length: 51 }, () => [0, 1]), holidays: [] }), false);
});

test('window labels', async () => {
  const { windowsLabel } = await import('../src/hours.ts');
  assert.deepEqual(windowsLabel([[0, WEEK_MIN]]), ['24/7']);
  assert.deepEqual(windowsLabel([]), ['24/7']);
  assert.deepEqual(windowsLabel([[1320, 1440 + 1260]]), ['Sun 22:00 – Mon 21:00']);
  assert.deepEqual(windowsLabel([[8640, WEEK_MIN]]), ['Sat 00:00 – Sun 00:00']);
});
