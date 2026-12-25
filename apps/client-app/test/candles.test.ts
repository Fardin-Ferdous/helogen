import { test } from 'node:test';
import assert from 'node:assert/strict';
import { combineBars } from '@helogen/market';
import { sinceFor, sinceParam, barsSince, mergeBars, tfParam, MAX_BARS, type Bar } from '../lib/candles.ts';

const bar = (t: number, c = t): Bar => ({ t, o: c, h: c, l: c, c });

test('since: full load first and every 200th tick (about 5 minutes), otherwise the newest bar time', () => {
  assert.equal(sinceFor(null, 1), null);
  assert.equal(sinceFor([], 1), null);
  assert.equal(sinceFor([bar(60_000), bar(120_000)], 1), 120_000);
  assert.equal(sinceFor([bar(60_000)], 200), null, 'full reload keeps the chart in step with the server');
  assert.equal(sinceFor([bar(60_000)], 40), 60_000);
});

test('server: odd since values give every bar; never an error or an empty answer by mistake', () => {
  const bars = [bar(60_000), bar(120_000), bar(180_000)];
  for (const bad of [null, '', 'abc', '-5', '0', '1e400', '12.5', '9007199254740993', "1; DROP TABLE x"]) assert.equal(barsSince(bars, bad).length, 3, String(bad));
  assert.deepEqual(barsSince(bars, '120000').map((b) => b.t), [120_000, 180_000]);
  assert.deepEqual(barsSince(bars, '999999999'), []);
});

test('client merge: the newest bar is replaced, new bars are added, the length is capped', () => {
  const old = [bar(60_000), bar(120_000, 5)];
  assert.deepEqual(mergeBars(old, [bar(120_000, 7), bar(180_000)]).map((b) => [b.t, b.c]), [[60_000, 60_000], [120_000, 7], [180_000, 180_000]]);
  assert.deepEqual(mergeBars(old, []), old, 'nothing new: unchanged');
  const many = Array.from({ length: MAX_BARS }, (_, i) => bar((i + 1) * 60_000));
  const m = mergeBars(many, [bar((MAX_BARS + 1) * 60_000)]);
  assert.equal(m.length, MAX_BARS);
  assert.equal(m[m.length - 1]!.t, (MAX_BARS + 1) * 60_000);
});

test('since parameter: only a positive whole bar time counts', () => {
  assert.equal(sinceParam('120000'), 120_000);
  for (const bad of [null, '', 'abc', '-5', '0', '12.5', '1e400', '9007199254740993']) assert.equal(sinceParam(bad), null, String(bad));
});

test('stored history and live bars: stored open kept, high/low widened, live close wins, oldest first', () => {
  const stored = [bar(60_000, 10), { t: 120_000, o: 20, h: 25, l: 18, c: 21 }];
  const mine = [{ t: 120_000, o: 22, h: 27, l: 19, c: 26 }, bar(180_000, 30)];
  assert.deepEqual(combineBars(stored, mine), [bar(60_000, 10), { t: 120_000, o: 20, h: 27, l: 18, c: 26 }, bar(180_000, 30)]);
  assert.deepEqual(combineBars([], mine), mine);
  assert.deepEqual(combineBars(stored, []), stored);
});

test('server: only 1 h, 4 h and 1 day are grouped by the server; anything else falls back to one-minute bars', () => {
  assert.equal(tfParam('60'), 60);
  assert.equal(tfParam('240'), 240);
  assert.equal(tfParam('1440'), 1440);
  for (const bad of [null, '', '1', '5', '30', '61', '10080', '-60', '60.0', '0060', '6e1', '60; DROP TABLE market_bars', ' 60', '9999']) assert.equal(tfParam(bad), null, String(bad));
});
