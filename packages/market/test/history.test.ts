import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChartHistory, HistoryError, historyPlan, type HistorySymbol } from '../src/history.ts';

const BTC: HistorySymbol = { symbol: 'BTCUSD', provider: 'binance', sourceSymbol: 'BTCUSDT', digits: 2, markupPoints: 0, minSpreadPoints: 0 };
const GBP: HistorySymbol = { symbol: 'GBPUSD', provider: 'hyperliquid', sourceSymbol: 'GBP', digits: 5, markupPoints: 0, minSpreadPoints: 3 };
const NOW = Date.parse('2026-12-14T12:00:00Z');
const MIN = 60_000;
const kline = (t: number, o: string, h: string, l: string, c: string, v = '1.5') => [t, o, h, l, c, v, t + MIN - 1, '0', 1, '0', '0', '0'];
function answer(body: unknown, status = 200, headers: Record<string, string> = {}) { return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers }); }
function make(fn: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  let now = NOW;
  const h = new ChartHistory({ now: () => now, sleep: async () => undefined, fetchImpl: async (url, init) => { calls.push({ url, init }); return fn(url, init); } });
  return { h, calls, tick: (ms: number) => { now += ms; } };
}

test('history: plans use the source frame that divides the asked one; unknown providers have none', () => {
  assert.deepEqual(historyPlan('binance', 45), { native: 15, factor: 3 });
  assert.deepEqual(historyPlan('binance', 2_880), { native: 1_440, factor: 2 });
  assert.deepEqual(historyPlan('binance', 20_160), { native: 10_080, factor: 2 });
  assert.deepEqual(historyPlan('binance', 3 * 43_200), { native: 43_200, factor: 3 });
  assert.deepEqual(historyPlan('hyperliquid', 360), { native: 120, factor: 3 }); // no 6h there
  assert.equal(historyPlan('tradermade', 60), null);
  assert.equal(historyPlan('binance', 7), null);
});

test('history: bars come back in customer points, oldest first, from the allow-listed host only', async () => {
  const t0 = NOW - 3 * MIN;
  const { h, calls } = make(() => answer([kline(t0, '100.005', '101.5', '99.001', '100.5'), kline(t0 + MIN, '100.5', '100.9', '100.1', '100.2'), kline(t0 + 2 * MIN, '100.2', '100.2', '100.2', '100.2')]));
  const p = await h.page(BTC, 1, null, 10);
  assert.match(calls[0]!.url, /^https:\/\/data-api\.binance\.vision\/api\/v3\/klines\?symbol=BTCUSDT&interval=1m&limit=11$/);
  assert.equal(calls[0]!.init.redirect, 'error');
  assert.deepEqual(p.candles.map((b) => [b.o, b.h, b.l, b.c]), [[10000, 10150, 9900, 10050], [10050, 10090, 10010, 10020], [10020, 10020, 10020, 10020]]);
  assert.equal(p.more, false); // fewer than asked: the start of history
});

test('history: the minimum spread and markup move old bars like the live bid', async () => {
  const t0 = NOW - MIN;
  const { h } = make(() => answer([{ t: t0, T: t0 + MIN - 1, s: 'xyz:GBP', i: '1m', o: '1.29010', c: '1.29020', h: '1.29030', l: '1.29000', v: '5', n: 1 }]));
  const p = await h.page(GBP, 1, null, 5);
  assert.deepEqual(p.candles.map((b) => [b.o, b.h, b.l, b.c]), [[129009, 129029, 128999, 129019]]); // 3-point spread: bid 1 point lower
});

test('history: bad rows are dropped (crossed, negative, exponent, off-grid, future, other coin)', async () => {
  const t0 = NOW - 10 * MIN;
  const { h } = make(() => answer([
    kline(t0, '100', '99', '98', '100'), kline(t0 + MIN, '-1', '2', '1', '1'), kline(t0 + 2 * MIN, '1e3', '1e3', '1e3', '1e3'),
    kline(t0 + 3 * MIN + 7, '1', '1', '1', '1'), kline(NOW + 5 * MIN, '1', '1', '1', '1'), [t0 + 4 * MIN, 1, 1, 1, 1, 1], 'junk', null,
    kline(t0 + 5 * MIN, '5', '6', '4', '5'),
  ]));
  const p = await h.page(BTC, 1, null, 50);
  assert.deepEqual(p.candles.map((b) => b.t), [t0 + 5 * MIN]);
  const g = make(() => answer([{ t: t0, s: 'xyz:EUR', o: '1', h: '1', l: '1', c: '1' }, { t: t0 + MIN, s: 'xyz:GBP', o: '1.2', h: '1.3', l: '1.1', c: '1.2' }]));
  assert.equal((await g.h.page(GBP, 1, null, 50)).candles.length, 1);
});

test('history: grouped frames drop the cut first bar of a full page, and paging asks before the oldest bar', async () => {
  const end = Date.parse('2026-12-14T12:00:00Z');
  const rows = Array.from({ length: 12 }, (_, i) => kline(end - (12 - i) * 15 * MIN, '10', '11', '9', '10'));
  const { h, calls } = make(() => answer(rows));
  const p = await h.page(BTC, 45, end, 3);
  assert.match(calls[0]!.url, new RegExp(`interval=15m&limit=12&endTime=${end - 1}$`));
  assert.equal(p.more, true);
  assert.ok(p.candles.length <= 3 && p.candles.every((b) => b.t % (45 * MIN) === 0 && b.t < end));
});

test('history: rate limits pause the host; three failures open the breaker for 30 s; answers are capped', async () => {
  const r = make(() => answer({ code: -1003 }, 429, { 'retry-after': '20' }));
  await assert.rejects(r.h.page(BTC, 1, null, 5), (e: HistoryError) => e.code === 'rate_limited');
  await assert.rejects(r.h.page(BTC, 1, NOW - 99 * MIN, 5), (e: HistoryError) => e.code === 'paused');
  assert.equal(r.calls.length, 1);
  r.tick(21_000);
  await assert.rejects(r.h.page(BTC, 1, NOW - 98 * MIN, 5), (e: HistoryError) => e.code === 'rate_limited');

  const d = make(() => answer('down', 503));
  for (let i = 0; i < 3; i++) await assert.rejects(d.h.page(BTC, 1, NOW - i * MIN, 5), (e: HistoryError) => e.code === 'down');
  assert.equal(d.calls.length, 6); // one retry each
  await assert.rejects(d.h.page(BTC, 1, NOW - 50 * MIN, 5), (e: HistoryError) => e.code === 'paused');
  assert.equal(d.calls.length, 6);

  const big = make(() => answer('[' + '1,'.repeat(1_100_000) + '1]'));
  await assert.rejects(big.h.page(BTC, 1, null, 5), (e: HistoryError) => e.code === 'bad_answer');
});

test('history: unsupported providers and odd source symbols never call out; older pages are cached', async () => {
  const { h, calls } = make(() => answer([kline(NOW - 2 * MIN, '1', '1', '1', '1')]));
  await assert.rejects(h.page({ ...BTC, provider: 'tradermade' }, 1, null, 5), (e: HistoryError) => e.code === 'unsupported');
  await assert.rejects(h.page({ ...BTC, sourceSymbol: 'BTC/USDT&x=1' }, 1, null, 5), (e: HistoryError) => e.code === 'unsupported');
  assert.equal(calls.length, 0);
  await h.page(BTC, 1, NOW - MIN, 5); await h.page(BTC, 1, NOW - MIN, 5);
  assert.equal(calls.length, 1);
});
