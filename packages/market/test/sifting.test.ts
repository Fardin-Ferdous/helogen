import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SiftingRest, SiftingStream, CallBudget, SiftingError, BinanceKlines, KlinesError,
  bucketStart, aggregate, applyPrice, mergeBars, marketOpen, isBar, type Bar, type WsLike,
} from '../src/index.ts';

const KEY = 'sft_' + 'a'.repeat(40);
const T0 = Date.UTC(2026, 11, 9, 12, 0, 0); // Wednesday 2026-12-09 12:00 UTC

function fakeFetch(answers: Array<{ status?: number; body: unknown; headers?: Record<string, string> } | 'throw'>) {
  const calls: { url: string; init: RequestInit }[] = [];
  let i = 0;
  const impl = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const a = answers[Math.min(i++, answers.length - 1)]!;
    if (a === 'throw') throw new Error(`connect failed for ${url}`);
    return new Response(typeof a.body === 'string' ? a.body : JSON.stringify(a.body), { status: a.status ?? 200, headers: a.headers });
  };
  return { impl, calls };
}
const budget = (monthly = 10_000) => new CallBudget({ monthly, minGapMs: 0, now: () => T0 });

test('time frames: bar starts, weeks on Monday, months on the 1st, 4h from 1h', () => {
  assert.equal(bucketStart('5m', T0 + 7 * 60_000 + 5_000), T0 + 5 * 60_000);
  assert.equal(bucketStart('4h', T0 + 3 * 3_600_000), Date.UTC(2026, 11, 9, 12));
  assert.equal(bucketStart('1D', T0), Date.UTC(2026, 11, 9));
  assert.equal(new Date(bucketStart('1W', T0)).toISOString(), '2026-12-07T00:00:00.000Z'); // Monday
  assert.equal(new Date(bucketStart('1M', T0)).toISOString(), '2026-12-01T00:00:00.000Z');
  const hours: Bar[] = Array.from({ length: 8 }, (_, k) => ({ t: Date.UTC(2026, 11, 9, k), o: 10 + k, h: 11 + k, l: 9 + k, c: 10.5 + k, v: 1 }));
  const four = aggregate(hours, '4h');
  assert.equal(four.length, 2);
  assert.deepEqual(four[0], { t: Date.UTC(2026, 11, 9, 0), o: 10, h: 14, l: 9, c: 13.5, v: 4 });
});

test('a live price updates the newest bar or starts the next one, never an older bar', () => {
  const s: Bar[] = [{ t: T0, o: 1, h: 1.2, l: 0.9, c: 1.1, v: 0 }];
  assert.equal(applyPrice(s, '1m', 1.3, T0 + 30_000), true);
  assert.deepEqual(s[0], { t: T0, o: 1, h: 1.3, l: 0.9, c: 1.3, v: 0 });
  assert.equal(applyPrice(s, '1m', 1.25, T0 + 61_000), true);
  assert.equal(s.length, 2);
  assert.equal(applyPrice(s, '1m', 5, T0 - 1), false, 'a price older than the newest bar is ignored');
  assert.equal(applyPrice(s, '1m', -1, T0 + 62_000), false);
  assert.equal(applyPrice([], '1m', 1, T0), false, 'no history, no made-up bar');
  mergeBars(s, [{ t: T0 + 60_000, o: 1.25, h: 1.4, l: 1.2, c: 1.35, v: 3 }, { t: T0 + 120_000, o: 1.35, h: 1.36, l: 1.3, c: 1.31, v: 1 }]);
  assert.equal(s.length, 3);
  assert.equal(s[1]!.c, 1.35);
  assert.equal(isBar({ t: T0, o: 1, h: 0.9, l: 0.8, c: 1, v: 0 }), false, 'high below open is not a bar');
});

test('market hours: forex closes Friday 17:00 New York, stocks keep the regular session, crypto never closes', () => {
  assert.equal(marketOpen('fx', Date.UTC(2026, 11, 11, 21, 59)), true); // Fri 16:59 New York (winter)
  assert.equal(marketOpen('fx', Date.UTC(2026, 11, 11, 22, 1)), false);
  assert.equal(marketOpen('fx', Date.UTC(2026, 11, 12, 12)), false); // Saturday
  assert.equal(marketOpen('fx', Date.UTC(2026, 11, 13, 22, 1)), true); // Sun 17:01 New York
  assert.equal(marketOpen('fx', Date.UTC(2026, 6, 10, 21, 1)), false, 'summer: Friday 17:00 New York is 21:00 UTC');
  assert.equal(marketOpen('us_stocks', Date.UTC(2026, 11, 9, 15)), true); // Wed 10:00 New York
  assert.equal(marketOpen('us_stocks', Date.UTC(2026, 11, 9, 22)), false);
  assert.equal(marketOpen('always', Date.UTC(2026, 11, 12, 12)), true);
});

test('SiftingIO bars: key only in the header, bad bars dropped, oldest first', async () => {
  const { impl, calls } = fakeFetch([{ body: { data: [
    { t: T0, o: 1.1, h: 1.2, l: 1.0, c: 1.15, v: 5 },
    { t: T0 - 60_000, o: 1.1, h: 1.1, l: 1.1, c: 1.1, v: 0 },
    { t: T0 + 60_000, o: 1.1, h: 1.0, l: 1.0, c: 1.1, v: 0 }, // high below open
    { t: 'x', o: 1, h: 1, l: 1, c: 1 },
    { t: T0 + 365 * 86_400_000, o: 1, h: 1, l: 1, c: 1, v: 0 }, // from the future
  ] }, headers: { 'x-quota-remaining': '9000' } }]);
  const b = budget();
  const r = new SiftingRest({ apiKey: KEY, budget: b, fetchImpl: impl, now: () => T0 });
  const bars = await r.bars('forex', 'EURUSD', { interval: '1m', start: T0 - 3_600_000, limit: 300, order: 'desc' });
  assert.deepEqual(bars.map((x) => x.t), [T0 - 60_000, T0]);
  assert.equal(calls.length, 1);
  assert.ok(!calls[0]!.url.includes(KEY), 'the key is never in the address');
  assert.equal((calls[0]!.init.headers as Record<string, string>)['x-api-key'], KEY);
  assert.match(calls[0]!.url, /^https:\/\/api\.sifting\.io\/v1\/hist\/forex\/EURUSD\/bars\?start=.*&interval=1m&limit=300&order=desc$/);
  assert.equal(calls[0]!.init.redirect, 'error');
  assert.equal(b.left, 9000, 'the provider\'s own count of calls left is used');
});

test('SiftingIO errors: no key or provider text in them; 401 pauses, 403 marks the market as not in the plan, 429 waits', async () => {
  const bad = fakeFetch([{ status: 401, body: { error: `invalid key ${KEY}` } }]);
  const r1 = new SiftingRest({ apiKey: KEY, budget: budget(), fetchImpl: bad.impl, now: () => T0 });
  await assert.rejects(r1.quote('forex', 'EURUSD'), (e: unknown) => e instanceof SiftingError && e.code === 'bad_key' && !e.message.includes(KEY));
  await assert.rejects(r1.quote('forex', 'EURUSD'), (e: unknown) => e instanceof SiftingError && e.code === 'paused');
  assert.equal(bad.calls.length, 1, 'no second call while paused');

  const plan = fakeFetch([{ status: 403, body: {} }, { body: { s: 'AAPL', b: '1', a: '2', t: T0 } }]);
  const r2 = new SiftingRest({ apiKey: KEY, budget: budget(), fetchImpl: plan.impl, now: () => T0 });
  await assert.rejects(r2.quote('stocks', 'AAPL'), (e: unknown) => e instanceof SiftingError && e.code === 'not_in_plan');
  await assert.rejects(r2.quote('stocks', 'AAPL'), (e: unknown) => e instanceof SiftingError && e.code === 'not_in_plan');
  assert.equal(plan.calls.length, 1);

  const busy = fakeFetch([{ status: 429, body: {}, headers: { 'retry-after': '30' } }]);
  let now = T0;
  const r3 = new SiftingRest({ apiKey: KEY, budget: new CallBudget({ monthly: 10_000, minGapMs: 0, now: () => now }), fetchImpl: busy.impl, now: () => now });
  await assert.rejects(r3.quote('forex', 'EURUSD'), (e: unknown) => e instanceof SiftingError && e.code === 'rate_limited');
  now += 10_000;
  await assert.rejects(r3.quote('forex', 'EURUSD'), (e: unknown) => e instanceof SiftingError && e.code === 'paused');

  const down = fakeFetch(['throw']);
  const r4 = new SiftingRest({ apiKey: KEY, budget: budget(), fetchImpl: down.impl, now: () => T0, sleep: async () => {} });
  await assert.rejects(r4.quote('forex', 'EURUSD'), (e: unknown) => e instanceof SiftingError && e.code === 'down' && !e.message.includes('sifting.io'));
  assert.equal(down.calls.length, 2, 'one retry on a network error');

  const wrong = fakeFetch([{ body: { s: 'GBPUSD', b: '1.2', a: '1.3', t: T0 } }]);
  const r5 = new SiftingRest({ apiKey: KEY, budget: budget(), fetchImpl: wrong.impl, now: () => T0 });
  await assert.rejects(r5.quote('forex', 'EURUSD'), (e: unknown) => e instanceof SiftingError && e.code === 'bad_answer', 'an answer for another symbol is refused');
  await assert.rejects(r5.quote('forex', '../x'), (e: unknown) => e instanceof SiftingError && e.code === 'not_found');
  assert.throws(() => new SiftingRest({ apiKey: 'not-a-key', budget: budget() }), SiftingError);
});

test('call budget: spreads the month, keeps half for charts, refuses when the month is spent', () => {
  let now = Date.UTC(2026, 11, 1);
  const b = new CallBudget({ monthly: 10_000, burst: 10, minGapMs: 0, now: () => now });
  let low = 0;
  while (b.take('low')) low++;
  assert.equal(low, 5, 'low-priority calls stop at half the bucket');
  let high = 0;
  while (b.take('high')) high++;
  assert.equal(high, 5);
  now += 3_600_000; // an hour later: about 13 calls' worth refilled, capped at the bucket
  assert.equal(b.take('high'), true);
  b.report(0);
  now += 3_600_000;
  assert.equal(b.take('high'), false, 'nothing left this month');
});

class FakeWs implements WsLike {
  readyState = 1;
  sent: Record<string, unknown>[] = [];
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: unknown) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  send(d: string) { this.sent.push(JSON.parse(d) as Record<string, unknown>); }
  close() { this.onclose?.({}); }
  msg(m: unknown) { this.onmessage?.({ data: JSON.stringify(m) }); }
}

test('stream: auth first, then subscribe up to the plan limit; only asked symbols are taken; time never goes back', () => {
  let now = T0;
  const sockets: FakeWs[] = [];
  const s = new SiftingStream({ apiKey: KEY, now: () => now, ws: () => { const w = new FakeWs(); sockets.push(w); return w; } });
  s.want('forex', 'EURUSD');
  const ws = sockets[0]!;
  ws.onopen?.({});
  assert.deepEqual(ws.sent[0], { op: 'auth', key: KEY });
  ws.msg({ f: 'ack', op: 'auth', tier: 'free', max_conn: 1, max_subs: 2 });
  assert.deepEqual(ws.sent[1], { op: 'subscribe', product: 'fx', symbols: ['EURUSD'] });
  now += 1_000; s.want('commodities', 'XAUUSD');
  assert.deepEqual(ws.sent[2], { op: 'subscribe', product: 'com', symbols: ['XAUUSD'] });
  now += 1_000; s.want('forex', 'GBPUSD');
  assert.equal(s.live('GBPUSD'), false, 'both slots were asked for in the last 30 s: no swap');
  now += 60_000; s.want('commodities', 'XAUUSD'); s.want('forex', 'GBPUSD');
  assert.equal(s.live('GBPUSD'), true, 'EURUSD was not asked for a while: swapped out');
  assert.equal(s.live('EURUSD'), false);
  assert.ok(ws.sent.some((m) => m.op === 'unsubscribe' && (m.symbols as string[]).includes('EURUSD')));

  ws.msg({ f: 'tick', s: 'XAUUSD', p: 3730.5, b: 3730, a: 3731, t: now - 500 });
  assert.equal(s.tick('XAUUSD')?.price, 3730.5);
  ws.msg({ f: 'tick', s: 'XAUUSD', p: 1, b: 1, a: 2, t: now - 5_000 });
  assert.equal(s.tick('XAUUSD')?.price, 3730.5, 'an older tick is ignored');
  ws.msg({ f: 'tick', s: 'BTCUSD', p: 50_000, b: 49_999, a: 50_001, t: now });
  assert.equal(s.tick('BTCUSD'), null, 'a symbol we did not ask for is ignored');
  ws.msg({ f: 'tick', s: 'GBPUSD', p: 1.3, b: 1.31, a: 1.29, t: now });
  assert.equal(s.tick('GBPUSD'), null, 'ask below bid is refused');
  ws.onmessage?.({ data: 'x'.repeat(70_000) });
  s.stop();
});

test('Binance candles and tickers: fixed host, checked numbers, only asked symbols, 429 waits', async () => {
  const k = fakeFetch([
    { body: [[T0, '1.0', '1.2', '0.9', '1.1', '10', T0 + 59_999], [T0 + 60_000, '1.1', '1.0', '1.0', '1.0', '1'], [T0 + 120_000, '1.1', '1.3', '1.0', '1.2', '2']] },
    { body: [{ symbol: 'BTCUSDT', lastPrice: '50000.1', priceChangePercent: '-1.5', closeTime: T0 }, { symbol: 'EVILUSDT', lastPrice: '1', priceChangePercent: '0', closeTime: T0 }] },
    { status: 429, body: {}, headers: { 'retry-after': '20' } },
  ]);
  const b = new BinanceKlines({ fetchImpl: k.impl, now: () => T0 + 200_000 });
  const bars = await b.bars('BTCUSDT', '1M', 2);
  assert.deepEqual(bars.map((x) => x.t), [T0, T0 + 120_000], 'the broken bar is dropped');
  assert.match(k.calls[0]!.url, /^https:\/\/data-api\.binance\.vision\/api\/v3\/klines\?symbol=BTCUSDT&interval=1M&limit=2$/);
  const t = await b.tickers(['BTCUSDT']);
  assert.deepEqual(t, [{ symbol: 'BTCUSDT', last: 50000.1, changePct: -1.5, t: T0 }]);
  await assert.rejects(b.bars('BTCUSDT', '1m', 5), (e: unknown) => e instanceof KlinesError && e.code === 'rate_limited');
  await assert.rejects(b.bars('BTCUSDT', '1m', 5), (e: unknown) => e instanceof KlinesError && e.code === 'paused');
  await assert.rejects(b.bars('btc/usdt', '1m', 5), (e: unknown) => e instanceof KlinesError && e.code === 'not_found');
});
