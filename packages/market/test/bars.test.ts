// Chart history (migration 0051): bars saved by the trade worker and read by the terminal chart.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { testDb, type TestDb } from '../../money/test/db.ts';
import { BarStore, groupCandles } from '../src/bars.ts';

const db: TestDb | null = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const MIN = 60_000;
const base = Math.floor(Date.now() / MIN) * MIN - 10 * MIN;
const bar = (i: number, o: number, h: number, l: number, c: number) => ({ t: base + i * MIN, o, h, l, c });

test('bars: saved and read back in order; the same minute widens high/low, keeps the open, takes the newer close', { skip: skip() }, async () => {
  const s = new BarStore(db!.query);
  assert.equal(await s.record([{ symbol: 'BTCUSD', digits: 2, candles: [bar(0, 100, 110, 95, 105), bar(1, 105, 108, 104, 107)] }]), 2);
  assert.equal(await s.record([{ symbol: 'BTCUSD', digits: 2, candles: [bar(1, 106, 112, 101, 111)] }]), 1);
  assert.deepEqual(await s.recent('BTCUSD', 2, base, 100), [bar(0, 100, 110, 95, 105), bar(1, 105, 112, 101, 111)]);
  // `since` and `limit`: only the newest bars, still oldest first.
  assert.deepEqual((await s.recent('BTCUSD', 2, base + MIN, 100)).map((b) => b.t), [base + MIN]);
  assert.deepEqual((await s.recent('BTCUSD', 2, 0, 1)).map((b) => b.t), [base + MIN]);
  // Other digits (staff changed the symbol): older bars are not shown and are never rewritten by the new scale.
  assert.deepEqual(await s.recent('BTCUSD', 3, base, 100), []);
  assert.equal(await s.record([{ symbol: 'BTCUSD', digits: 3, candles: [bar(1, 1, 999999, 1, 2)] }]), 0);
  assert.equal((await s.recent('BTCUSD', 2, base, 100))[1]!.h, 112);
});

test('bars: junk is refused by the code and by the database', { skip: skip() }, async () => {
  const s = new BarStore(db!.query);
  // Not on a minute, high below low, zero or negative prices, unsafe numbers, odd symbol or digits, unknown symbol.
  assert.equal(await s.record([{ symbol: 'ETHUSD', digits: 2, candles: [
    { t: base + 1, o: 1, h: 1, l: 1, c: 1 }, bar(2, 5, 4, 6, 5), bar(3, 0, 1, 0, 1), bar(4, -1, 1, -1, 1), bar(5, 2 ** 60, 2 ** 60, 1, 2 ** 60),
  ] }, { symbol: 'eth; drop', digits: 2, candles: [bar(6, 1, 1, 1, 1)] }, { symbol: 'ETHUSD', digits: 9, candles: [bar(7, 1, 1, 1, 1)] },
  { symbol: 'NOPE99', digits: 2, candles: [bar(8, 1, 1, 1, 1)] }]), 0);
  assert.deepEqual(await s.recent('ETHUSD', 2, 0, 100), []);
  await assert.rejects(db!.raw(`INSERT INTO market_bars (symbol, t, digits, o, h, l, c) VALUES ('ETHUSD', now(), 2, 1, 1, 1, 1)`, []), /check/i, 'time must be a whole minute');
  await assert.rejects(db!.raw(`INSERT INTO market_bars (symbol, t, digits, o, h, l, c) VALUES ('ETHUSD', to_timestamp(60), 2, 5, 4, 6, 5)`, []), /market_bars_shape/);
  await assert.rejects(db!.raw(`INSERT INTO market_bars (symbol, t, digits, o, h, l, c) VALUES ('NOPE99', to_timestamp(60), 2, 1, 1, 1, 1)`, []), /foreign key/i);
  assert.deepEqual(await s.recent('bad symbol', 2, 0, 10), []);
  assert.deepEqual(await s.recent('ETHUSD', 2, Number.NaN, 10), []);
});

test('bars: pruning removes only bars older than the kept days', { skip: skip() }, async () => {
  const s = new BarStore(db!.query);
  const old = Math.floor((Date.now() - 20 * 86_400_000) / MIN) * MIN;
  assert.equal(await s.record([{ symbol: 'SOLUSD', digits: 2, candles: [{ t: old, o: 1, h: 1, l: 1, c: 1 }, bar(0, 2, 2, 2, 2)] }]), 2);
  assert.equal(await s.prune(14), 1);
  assert.deepEqual((await s.recent('SOLUSD', 2, 0, 10)).map((b) => b.t), [base]);
});

test('bars: longer frames are grouped by the database (first open, high, low, last close), only from saved minutes', { skip: skip() }, async () => {
  const s = new BarStore(db!.query);
  const H = 60 * MIN;
  const h0 = Math.floor((Date.now() - 3 * H) / H) * H; // the start of an hour three hours ago
  const at = (m: number, o: number, h: number, l: number, c: number) => ({ t: h0 + m * MIN, o, h, l, c });
  assert.equal(await s.record([{ symbol: 'XRPUSD', digits: 4, candles: [
    at(0, 100, 105, 99, 104), at(30, 104, 120, 103, 110), at(59, 110, 111, 90, 95), // first hour
    at(60, 95, 96, 94, 96), at(61, 96, 99, 95, 98), // second hour
  ] }]), 5);
  assert.deepEqual(await s.grouped('XRPUSD', 4, h0, 60), [{ t: h0, o: 100, h: 120, l: 90, c: 95 }, { t: h0 + H, o: 95, h: 99, l: 94, c: 98 }]);
  // `since` inside a bucket still gives the whole bucket; `limit` keeps the newest.
  assert.deepEqual((await s.grouped('XRPUSD', 4, h0 + 30 * MIN, 60)).map((b) => b.t), [h0, h0 + H]);
  assert.deepEqual((await s.grouped('XRPUSD', 4, h0, 60, 1)).map((b) => b.t), [h0 + H]);
  const day = await s.grouped('XRPUSD', 4, h0, 1_440);
  assert.equal(day.length >= 1, true);
  assert.equal(day.reduce((n, b) => n + (b.h === 120 ? 1 : 0), 0), 1);
  // Abuse: frames the server does not group, odd symbols and times give nothing.
  for (const m of [0, 1, 5, 59, 61, 10_080, -60, Number.NaN]) assert.deepEqual(await s.grouped('XRPUSD', 4, h0, m), [], String(m));
  assert.deepEqual(await s.grouped("XRPUSD'; --", 4, h0, 60), []);
  assert.deepEqual(await s.grouped('XRPUSD', 4, Number.POSITIVE_INFINITY, 60), []);
});

test('bars: one-minute bars grouped in code match the database rule', () => {
  const H = 60 * MIN;
  const g = groupCandles([{ t: 2 * H + 59 * MIN, o: 3, h: 4, l: 1, c: 2 }, { t: 2 * H, o: 10, h: 12, l: 9, c: 11 }, { t: 3 * H, o: 5, h: 5, l: 5, c: 5 }], 60);
  assert.deepEqual(g, [{ t: 2 * H, o: 10, h: 12, l: 1, c: 2 }, { t: 3 * H, o: 5, h: 5, l: 5, c: 5 }]);
  assert.deepEqual(groupCandles([{ t: MIN, o: 1, h: 1, l: 1, c: 1 }], 1), [{ t: MIN, o: 1, h: 1, l: 1, c: 1 }]);
});

test('bars: daySeries gives today\'s buckets, a day open only when the first bar is at the start, junk symbols skipped', { skip: skip() }, async () => {
  const s = new BarStore(db!.query);
  const start = Math.floor(Date.now() / (15 * MIN)) * 15 * MIN - 45 * MIN;
  const at = (m: number, o: number, c: number) => ({ t: start + m * MIN, o, h: Math.max(o, c), l: Math.min(o, c), c });
  await s.record([{ symbol: 'ETHUSD', digits: 2, candles: [at(0, 100, 101), at(7, 101, 103), at(16, 103, 99), at(31, 99, 104)] }]);
  await s.record([{ symbol: 'XRPUSD', digits: 4, candles: [at(20, 50, 52), at(33, 52, 51)] }]);
  const d = await s.daySeries(['ETHUSD', 'XRPUSD', "x'; DROP TABLE market_bars;--"], start, 15);
  assert.deepEqual(d.get('ETHUSD'), { digits: 2, open: 100, closes: [103, 99, 104] });
  // XRPUSD's first saved bar is 20 minutes after the start: no day open is claimed, the chart still has its points.
  assert.deepEqual(d.get('XRPUSD'), { digits: 4, open: null, closes: [52, 51] });
  assert.equal(d.size, 2);
  assert.equal((await s.daySeries([], start)).size, 0);
});
