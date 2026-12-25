/**
 * The keyless live sources (0046): Binance Futures (gold, oil) and Hyperliquid (GBP, JPY) against fakes. Fixed hosts,
 * no redirects, a timeout on every call, only asked symbols kept, bad numbers dropped, quote times never in the future,
 * one retry on 5xx and none on 4xx, one bad coin never blanks the others, calls inside the gap reuse the answer.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BinanceFuturesProvider, HyperliquidProvider, ProviderHttpError } from '../src/providers.ts';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const noSleep = async () => {};

test('Binance Futures: one fixed host, only asked symbols, strict numbers, book time clamped', async () => {
  const calls: { url: URL; init: RequestInit }[] = [];
  const now = 1_800_000_000_000;
  const p = new BinanceFuturesProvider({ now: () => now, sleep: noSleep, fetchImpl: async (u, init) => {
    calls.push({ url: new URL(u), init });
    return json([
      { symbol: 'XAUUSDT', bidPrice: '3731.28', askPrice: '3731.29', time: now - 300 },
      { symbol: 'CLUSDT', bidPrice: '76.56', askPrice: '76.57', time: now + 999_999 },
      { symbol: 'XAUUSDT', bidPrice: '1', askPrice: '2', time: now }, // repeat: ignored
      { symbol: 'BTCUSDT', bidPrice: '1', askPrice: '2', time: now }, // not asked
      { symbol: 'XAGUSDT', bidPrice: '1e3', askPrice: '2', time: now }, // exponent
      { symbol: 'BZUSDT', bidPrice: -1, askPrice: '2', time: now }, null, 'x',
    ]);
  } });
  const q = await p.fetch(['XAUUSDT', 'CLUSDT', 'XAGUSDT', 'BZUSDT', 'bad/symbol']);
  assert.deepEqual(q.map((x) => [x.source, x.bid, x.ask, x.ts]), [['XAUUSDT', '3731.28', '3731.29', now - 300], ['CLUSDT', '76.56', '76.57', now]]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url.origin + calls[0]!.url.pathname, 'https://fapi.binance.com/fapi/v1/ticker/bookTicker');
  assert.equal(calls[0]!.init.redirect, 'error');
  assert.ok(calls[0]!.init.signal, 'every call has a timeout');
  await p.fetch(['BZUSDT', 'CLUSDT', 'XAGUSDT', 'XAUUSDT']);
  assert.equal(calls.length, 1, 'same symbols inside the gap reuse the answer');
});

test('Binance Futures: retries a 5xx once, never a 4xx; a non-list answer or a huge one is an error', async () => {
  let n = 0;
  const flaky = new BinanceFuturesProvider({ sleep: noSleep, fetchImpl: async () => (++n === 1 ? json({}, 503) : json([{ symbol: 'CLUSDT', bidPrice: '1.0', askPrice: '1.1' }])) });
  assert.equal((await flaky.fetch(['CLUSDT'])).length, 1);
  assert.equal(n, 2);
  let m = 0;
  const limited = new BinanceFuturesProvider({ sleep: noSleep, fetchImpl: async () => { m++; return json({ code: -1003 }, 429); } });
  await assert.rejects(limited.fetch(['CLUSDT']), (e) => e instanceof ProviderHttpError && e.status === 429);
  assert.equal(m, 1, 'no retry into a rate limit');
  await assert.rejects(new BinanceFuturesProvider({ sleep: noSleep, fetchImpl: async () => json({ msg: 'x' }) }).fetch(['CLUSDT']), ProviderHttpError);
  await assert.rejects(new BinanceFuturesProvider({ sleep: noSleep, fetchImpl: async () => new Response('['.padEnd(600_000, ' ')) }).fetch(['CLUSDT']), /too large/);
  const down = new BinanceFuturesProvider({ sleep: noSleep, fetchImpl: async () => { throw new Error('connect ECONNREFUSED https://fapi.binance.com/secret'); } });
  await assert.rejects(down.fetch(['CLUSDT']), (e: Error) => e.message === 'Binance Futures did not answer', 'no inner error text passed on');
});

test('Hyperliquid: fixed host and market, top of book, only the coin asked for, one bad coin does not blank the rest', async () => {
  const bodies: string[] = [];
  const now = 1_800_000_000_000;
  const p = new HyperliquidProvider({ now: () => now, sleep: noSleep, fetchImpl: async (u, init) => {
    assert.equal(u, 'https://api.hyperliquid.xyz/info');
    assert.equal(init.method, 'POST');
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal);
    const b = JSON.parse(String(init.body)) as { type: string; coin: string };
    bodies.push(b.coin);
    assert.equal(b.type, 'l2Book');
    if (b.coin === 'xyz:JPY') return json({ coin: 'xyz:JPY', time: now - 50, levels: [[{ px: '161.26', sz: '9', n: 1 }], [{ px: '161.28', sz: '9', n: 1 }]] });
    if (b.coin === 'xyz:GBP') return json({ coin: 'xyz:GBP', time: now + 10_000, levels: [[{ px: '1.2895', sz: '1', n: 1 }], [{ px: '1.2896', sz: '1', n: 1 }]] });
    if (b.coin === 'xyz:EVIL') return json({ coin: 'xyz:GOLD', time: now, levels: [[{ px: '1' }], [{ px: '2' }]] }); // answers another coin
    if (b.coin === 'xyz:BADPX') return json({ coin: 'xyz:BADPX', time: now, levels: [[{ px: 1 }], [{ px: '2' }]] });
    return json(null, 422);
  } });
  const q = await p.fetch(['JPY', 'GBP', 'EVIL', 'BADPX', 'NOPE', 'xyz:GOLD']);
  assert.deepEqual(q.map((x) => [x.source, x.bid, x.ask, x.ts]), [['GBP', '1.2895', '1.2896', now], ['JPY', '161.26', '161.28', now - 50]]);
  assert.ok(!bodies.some((c) => c.includes('xyz:xyz')), 'a source with a colon is never sent');
  assert.ok(bodies.every((c) => c.startsWith('xyz:')), 'always the fixed market');
});

test('Hyperliquid: every coin failing is an error; at most 20 coins; calls inside the gap reuse the answer', async () => {
  await assert.rejects(new HyperliquidProvider({ sleep: noSleep, fetchImpl: async () => json({ error: 'x' }, 429) }).fetch(['JPY']), ProviderHttpError);
  let n = 0; let now = 0;
  const p = new HyperliquidProvider({ now: () => now, sleep: noSleep, minGapMs: 1_000, fetchImpl: async (_u, init) => {
    n++; const coin = (JSON.parse(String(init.body)) as { coin: string }).coin;
    return json({ coin, time: 0, levels: [[{ px: '1.0' }], [{ px: '1.1' }]] });
  } });
  const many = Array.from({ length: 30 }, (_, i) => `C${String(i).padStart(2, '0')}`);
  assert.equal((await p.fetch(many)).length, 20);
  assert.equal(n, 20);
  now += 500; await p.fetch(many); assert.equal(n, 20, 'no new requests inside the gap');
  now += 600; await p.fetch(many); assert.equal(n, 40);
});
