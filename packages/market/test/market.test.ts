/**
 * Live prices without a database: exact price maths and rounding, markup, the Binance provider against a fake Binance
 * (bad answers, wrong symbols, redirects, timeouts, rate limits), the jump guard, stale prices, production never
 * showing demo prices, and the trading switches.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decimalToPoints, customerPrice } from '../src/price.ts';
import { BinanceProvider, TraderMadeProvider, DemoProvider, ProviderHttpError, type PriceProvider, type ProviderQuote } from '../src/providers.ts';
import { MarketConfigService, DEFAULT_SYMBOLS, type MarketState, type SymbolConfig } from '../src/config.ts';
import { MarketFeed } from '../src/feed.ts';

test('price maths: decimals to points without floats; bid rounds down, ask rounds up', () => {
  assert.equal(decimalToPoints('46468.45000000', 2, 'down'), 4_646_845);
  assert.equal(decimalToPoints('46468.451', 2, 'down'), 4_646_845);
  assert.equal(decimalToPoints('46468.451', 2, 'up'), 4_646_846);
  assert.equal(decimalToPoints('46468.45000000', 2, 'up'), 4_646_845, 'only real extra digits round up');
  assert.equal(decimalToPoints('0.1', 5, 'down'), 10_000);
  assert.equal(decimalToPoints('7', 0, 'down'), 7);
  for (const bad of ['-1', '1e5', '0x10', ' 1', '1.', '.5', 'NaN', '', '1,000', '9'.repeat(13)]) assert.equal(decimalToPoints(bad, 2, 'down'), null, bad);
  assert.equal(decimalToPoints('999999999999.99999999', 8, 'down'), null, 'beyond safe integers is refused');
});

test('markup and minimum spread: added in whole points, odd point to the ask; nonsense refused', () => {
  const s = { digits: 2, markupPoints: 0, minSpreadPoints: 0 };
  assert.deepEqual(customerPrice('100.004', '100.011', s), { bid: 10_000, ask: 10_002 }, 'never narrower than the provider');
  assert.deepEqual(customerPrice('100.00', '100.01', { ...s, markupPoints: 5 }), { bid: 9_998, ask: 10_004 });
  assert.deepEqual(customerPrice('100.00', '100.01', { ...s, minSpreadPoints: 10 }), { bid: 9_996, ask: 10_006 });
  assert.deepEqual(customerPrice('100.00', '100.01', { ...s, markupPoints: 2, minSpreadPoints: 2 }), { bid: 9_999, ask: 10_002 }, 'min spread already met');
  assert.equal(customerPrice('100.02', '100.01', s), null, 'crossed');
  assert.equal(customerPrice('0', '0', s), null, 'zero');
  assert.equal(customerPrice('0.01', '0.02', { ...s, markupPoints: 10 }), null, 'markup cannot push the bid to zero or below');
});

/* ------------------------------ fake Binance ------------------------------ */
type Handler = (url: URL, init: RequestInit) => Response | Promise<Response>;
function fakeBinance(h: Handler) {
  const calls: string[] = [];
  const fetchImpl = async (u: string, init: RequestInit) => { calls.push(u); return h(new URL(u), init); };
  return { calls, fetchImpl };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const book = (symbol: string, bid: string, ask: string) => ({ symbol, bidPrice: bid, bidQty: '1', askPrice: ask, askQty: '1' });

test('Binance: only allow-listed HTTPS hosts; no redirects; strict parsing; never a symbol it did not ask for', async () => {
  for (const bad of ['http://api.binance.com', 'https://evil.example.com', 'https://api.binance.com.evil.io', 'https://user:pw@api.binance.com', 'https://api.binance.com:8443']) {
    assert.throws(() => new BinanceProvider({ baseUrl: bad }), /BINANCE_API_URL/, bad);
  }
  let seenInit: RequestInit | undefined;
  const f = fakeBinance((url, init) => {
    seenInit = init;
    assert.equal(url.pathname, '/api/v3/ticker/bookTicker');
    return json([book('BTCUSDT', '46468.45', '46468.46'), book('ETHUSDT', '1e3', '1448.51'), book('EVILUSDT', '1', '2'), { symbol: 'XRPUSDT', bidPrice: 1, askPrice: '2' }, null, 'x']);
  });
  const p = new BinanceProvider({ fetchImpl: f.fetchImpl });
  const q = await p.fetch(['BTCUSDT', 'ETHUSDT', 'XRPUSDT', 'bad symbol', 'BTCUSDT']);
  assert.deepEqual(q.map((x) => [x.source, x.bid, x.ask]), [['BTCUSDT', '46468.45', '46468.46']]);
  assert.equal(seenInit?.redirect, 'error');
  assert.ok(seenInit?.signal, 'every call has a timeout');
  assert.ok(!f.calls[0]!.includes('bad'), 'invalid symbols are never sent');
  assert.match(f.calls[0]!, /^https:\/\/data-api\.binance\.vision\//);
});

test('Binance: one wrong symbol does not blank the rest; 5xx retried once with backoff; 4xx / rate limits not retried', async () => {
  const f = fakeBinance((url) => {
    const one = url.searchParams.get('symbol');
    if (url.searchParams.get('symbols')) return json({ code: -1121, msg: 'Invalid symbol.' }, 400);
    return one === 'NOPEUSDT' ? json({ code: -1121, msg: 'Invalid symbol.' }, 400) : json(book(one!, '2.0', '2.1'));
  });
  let now = 0;
  const p = new BinanceProvider({ fetchImpl: f.fetchImpl, now: () => now });
  assert.deepEqual((await p.fetch(['AAAUSDT', 'NOPEUSDT', 'BBBUSDT'])).map((x) => x.source), ['AAAUSDT', 'BBBUSDT']);
  f.calls.length = 0;
  await p.fetch(['AAAUSDT', 'NOPEUSDT', 'BBBUSDT']);
  assert.ok(!f.calls.some((c) => c.includes('NOPE')), 'a bad symbol is skipped for a minute');
  now += 61_000;
  f.calls.length = 0;
  await p.fetch(['NOPEUSDT', 'AAAUSDT']);
  assert.ok(f.calls.some((c) => c.includes('NOPE')), 'then asked again');

  let n = 0; const sleeps: number[] = [];
  const flaky = new BinanceProvider({ fetchImpl: async () => (++n === 1 ? json({}, 503) : json([book('BTCUSDT', '1.0', '1.1')])), sleep: async (ms) => { sleeps.push(ms); } });
  assert.equal((await flaky.fetch(['BTCUSDT'])).length, 1);
  assert.deepEqual([n, sleeps], [2, [250]]);

  let m = 0;
  const limited = new BinanceProvider({ fetchImpl: async () => { m++; return json({ code: -1003, msg: 'Too many requests' }, 429); }, sleep: async () => {} });
  await assert.rejects(limited.fetch(['BTCUSDT', 'ETHUSDT']), (e: unknown) => e instanceof ProviderHttpError && e.status === 429);
  assert.equal(m, 1, 'rate limit: no retry, no per-symbol storm');

  const huge = new BinanceProvider({ fetchImpl: async () => new Response('['.padEnd(600_000, ' ')), sleep: async () => {} });
  await assert.rejects(huge.fetch(['BTCUSDT']), /too large/);
});

/* ------------------------------ fake TraderMade (Step 7) ------------------------------ */
const KEY = 'tmKEY_secret_12345';
const fx = (base: string, quote: string, bid: unknown, ask: unknown, timestamp: unknown = 1_700_000_000) => ({ base_currency: base, quote_currency: quote, bid, ask, mid: 0, timestamp });
const cfd = (instrument: string, bid: unknown, ask: unknown, timestamp: unknown = 1_700_000_000) => ({ instrument, bid, ask, mid: 0, timestamp });

test('TraderMade: fixed host, key only in the query, forex and CFD rows, never a symbol it did not ask for', async () => {
  assert.throws(() => new TraderMadeProvider({ apiKey: '' }), /TRADERMADE_API_KEY/);
  assert.throws(() => new TraderMadeProvider({ apiKey: 'short' }), /TRADERMADE_API_KEY/);
  assert.throws(() => new TraderMadeProvider({ apiKey: ['abcdefgh', 'currency=EVIL'].join('&') }), /TRADERMADE_API_KEY/, 'no query injection through the key');
  let seen: RequestInit | undefined;
  const f = fakeBinance((url, init) => {
    seen = init;
    assert.equal(url.hostname, 'marketdata.tradermade.com');
    assert.equal(url.pathname, '/api/v1/live');
    assert.equal(url.searchParams.get('api_key'), KEY);
    return json({ endpoint: 'live', requested_time: 'x', quotes: [
      fx('EUR', 'USD', 1.08452, 1.08455), fx('GBP', 'USD', '1.27120', '1.27131'), cfd('OIL', 71.25, 71.29),
      cfd('EVIL', 1, 2), fx('USD', 'JPY', 1e21, 2e21), fx('EUR', 'USD', 9, 9), cfd('XAUUSD', -1, 2), cfd('UK100', 'NaN', '1'), null, 'x',
    ] });
  });
  const now = 1_700_000_005_000;
  const p = new TraderMadeProvider({ apiKey: KEY, fetchImpl: f.fetchImpl, now: () => now });
  const q = await p.fetch(['EURUSD', 'GBPUSD', 'OIL', 'USDJPY', 'XAUUSD', 'UK100', 'bad symbol']);
  assert.deepEqual(q.map((x) => [x.source, x.bid, x.ask, x.ts]), [
    ['EURUSD', '1.08452', '1.08455', 1_700_000_000_000], ['GBPUSD', '1.27120', '1.27131', 1_700_000_000_000], ['OIL', '71.25', '71.29', 1_700_000_000_000],
  ], 'exponent numbers, negatives, NaN text, a repeated EURUSD and symbols not asked for are all dropped');
  assert.equal(seen?.redirect, 'error');
  assert.ok(seen?.signal, 'every call has a timeout');
  assert.ok(!f.calls[0]!.includes('bad'), 'invalid symbols are never sent');

  const future = new TraderMadeProvider({ apiKey: KEY, now: () => 1_000, fetchImpl: async () => json({ quotes: [fx('EUR', 'USD', 1.1, 1.2, 9_999_999_999)] }) });
  assert.equal((await future.fetch(['EURUSD']))[0]!.ts, 1_000, 'a quote time in the future is clamped to now');
});

test('TraderMade: 10 symbols a request; repeat calls inside the gap reuse the answer', async () => {
  const f = fakeBinance((url) => json({ quotes: url.searchParams.get('currency')!.split(',').map((s) => cfd(s, 1.5, 1.6)) }));
  let now = 0;
  const p = new TraderMadeProvider({ apiKey: KEY, fetchImpl: f.fetchImpl, now: () => now, minGapMs: 1_000 });
  const syms = Array.from({ length: 23 }, (_, i) => `SYM${String(i).padStart(2, '0')}`);
  assert.equal((await p.fetch(syms)).length, 23);
  assert.deepEqual(f.calls.map((c) => new URL(c).searchParams.get('currency')!.split(',').length), [10, 10, 3]);
  now += 500;
  assert.equal((await p.fetch(syms)).length, 23);
  assert.equal(f.calls.length, 3, 'no new request inside the gap');
  now += 600;
  await p.fetch(syms);
  assert.equal(f.calls.length, 6, 'asked again after the gap');
  await p.fetch(['SYM00']);
  assert.equal(f.calls.length, 7, 'a different set of symbols is not served from the reuse');
});

test('TraderMade: errors inside HTTP 200, 4xx not retried, 5xx and network retried once, the key never leaks', async () => {
  const noLeak = (e: unknown) => { assert.ok(e instanceof Error); assert.ok(!e.message.includes(KEY) && !String(e.stack).includes(KEY), 'key in error'); return true; };
  let n = 0;
  const badKey = new TraderMadeProvider({ apiKey: KEY, sleep: async () => {}, fetchImpl: async () => { n++; return json({ error: 401, message: `Invalid API Key ${KEY}` }); } });
  await assert.rejects(badKey.fetch(['EURUSD']), (e: unknown) => noLeak(e) && e instanceof ProviderHttpError && e.status === 401);
  assert.equal(n, 1, 'an error inside HTTP 200 is not retried');

  n = 0;
  const weekend = new TraderMadeProvider({ apiKey: KEY, sleep: async () => {}, fetchImpl: async () => { n++; return json({ message: 'no data' }, 403); } });
  await assert.rejects(weekend.fetch(['EURUSD']), (e: unknown) => noLeak(e) && e instanceof ProviderHttpError && e.status === 403);
  assert.equal(n, 1, '4xx: no retry');

  const odd = new TraderMadeProvider({ apiKey: KEY, fetchImpl: async () => json({ quotes: 'nope' }) });
  await assert.rejects(odd.fetch(['EURUSD']), (e: unknown) => e instanceof ProviderHttpError && e.status === 502);
  const notJson = new TraderMadeProvider({ apiKey: KEY, fetchImpl: async () => new Response(`<html>${KEY}</html>`) });
  await assert.rejects(notJson.fetch(['EURUSD']), (e: unknown) => noLeak(e));

  n = 0; const sleeps: number[] = [];
  const flaky = new TraderMadeProvider({ apiKey: KEY, sleep: async (ms) => { sleeps.push(ms); }, fetchImpl: async () => (++n === 1 ? json({}, 503) : json({ quotes: [fx('EUR', 'USD', 1.1, 1.2)] })) });
  assert.equal((await flaky.fetch(['EURUSD'])).length, 1);
  assert.deepEqual([n, sleeps], [2, [250]]);

  n = 0;
  const net = new TraderMadeProvider({ apiKey: KEY, sleep: async () => {}, fetchImpl: async (u) => { n++; throw new TypeError(`fetch failed for ${u}`); } });
  await assert.rejects(net.fetch(['EURUSD']), (e: unknown) => noLeak(e) && /did not answer/.test((e as Error).message));
  assert.equal(n, 2, 'network error: one retry');

  const huge = new TraderMadeProvider({ apiKey: KEY, fetchImpl: async () => new Response('{'.padEnd(600_000, ' ')) });
  await assert.rejects(huge.fetch(['EURUSD']), /too large/);
});

/* ------------------------------ feed rig ------------------------------ */
class Fixed implements PriceProvider {
  quotes = new Map<string, [string, string]>();
  fail = false; calls = 0;
  constructor(readonly id: string, readonly live: boolean, private readonly clock: () => number) {}
  get label() { return this.id; }
  async fetch(sources: readonly string[]): Promise<ProviderQuote[]> {
    this.calls++;
    if (this.fail) throw new Error('down');
    return sources.filter((s) => this.quotes.has(s)).map((s) => ({ source: s, bid: this.quotes.get(s)![0], ask: this.quotes.get(s)![1], ts: this.clock() }));
  }
}
const sym = (o: Partial<SymbolConfig> & { symbol: string; sourceSymbol: string; provider: string }): SymbolConfig =>
  ({ name: o.symbol, category: 'crypto', digits: 2, markupPoints: 0, minSpreadPoints: 0, enabled: true, tradeMode: 'open', sortOrder: 1, ...o });

function rig(symbols: SymbolConfig[], opts: { production?: boolean } = {}) {
  let now = 1_000_000;
  const clock = () => now;
  const live = new Fixed('binance', true, clock);
  const demo = new Fixed('demo', false, clock);
  const state: MarketState = { symbols, settings: { tradingPaused: false, pauseReason: null, staleAfterMs: 5_000, maxJumpBp: 1_000 }, ok: true, at: 0 };
  const config = { state: async () => state } as unknown as MarketConfigService;
  const feed = new MarketFeed({ config, providers: [live, demo], production: opts.production ?? false, minIntervalMs: 0, now: clock, breakerTimeoutMs: 500, waitOnSnapshot: true });
  return { feed, live, demo, state, tick: (ms: number) => { now += ms; } };
}

test('feed: customer prices with markup, provider prices and markup never sent to customers; hidden symbols left out', async () => {
  const r = rig([
    sym({ symbol: 'BTCUSD', provider: 'binance', sourceSymbol: 'BTCUSDT', markupPoints: 300 }),
    sym({ symbol: 'ETHUSD', provider: 'binance', sourceSymbol: 'ETHUSDT', enabled: false }),
  ]);
  r.live.quotes.set('BTCUSDT', ['46468.45', '46468.46']).set('ETHUSDT', ['1448.50', '1448.51']);
  const s = await r.feed.snapshot();
  assert.equal(s.status, 'live');
  assert.deepEqual(s.quotes.map((q) => [q.symbol, q.bid, q.ask, q.spread, q.trade, q.demo]), [['BTCUSD', '46466.95', '46469.96', '301', 'open', false]]);
  const body = JSON.stringify(s);
  assert.ok(!/46468\.45|rawBid|markup|binance|BTCUSDT/.test(body), 'customers never see provider prices, markup or the source');
  const staff = await r.feed.staffSnapshot();
  assert.deepEqual(staff.quotes.map((q) => [q.symbol, q.rawBid, q.bid, q.enabled]), [['BTCUSD', '46468.45', '46466.95', true], ['ETHUSD', '1448.50', '1448.50', false]]);
});

test('feed: production never shows demo prices; development marks them as demo', async () => {
  const symbols = [sym({ symbol: 'GBPUSD', provider: 'demo', sourceSymbol: 'GBPUSD', digits: 5 }), sym({ symbol: 'BTCUSD', provider: 'binance', sourceSymbol: 'BTCUSDT' }), sym({ symbol: 'ZZZ', provider: 'nobody', sourceSymbol: 'ZZZ' })];
  const dev = rig(symbols);
  dev.demo.quotes.set('GBPUSD', ['1.27120', '1.27123']); dev.live.quotes.set('BTCUSDT', ['1.00', '1.01']);
  assert.deepEqual((await dev.feed.snapshot()).quotes.map((q) => [q.symbol, q.demo]), [['GBPUSD', true], ['BTCUSD', false]]);
  const prod = rig(symbols, { production: true });
  prod.demo.quotes.set('GBPUSD', ['1.27120', '1.27123']); prod.live.quotes.set('BTCUSDT', ['1.00', '1.01']);
  assert.deepEqual((await prod.feed.snapshot()).quotes.map((q) => q.symbol), ['BTCUSD']);
  assert.equal(prod.demo.calls, 0, 'the demo provider is not even asked in production');
  assert.equal((await prod.feed.tradeCheck('GBPUSD', 'open')).ok, false);
});

test('feed: a wild jump is ignored until seen 3 times in a row; nonsense prices never shown', async () => {
  const r = rig([sym({ symbol: 'BTCUSD', provider: 'binance', sourceSymbol: 'BTCUSDT' })]);
  r.live.quotes.set('BTCUSDT', ['100.00', '100.01']);
  await r.feed.snapshot();
  r.live.quotes.set('BTCUSDT', ['1.00', '1.01']); // -99 %: a bad tick
  assert.equal((await r.feed.snapshot()).quotes[0]!.bid, '100.00');
  assert.equal((await r.feed.snapshot()).quotes[0]!.bid, '100.00');
  assert.equal((await r.feed.snapshot()).quotes[0]!.bid, '1.00', 'third time in a row: a real move');
  r.live.quotes.set('BTCUSDT', ['1.05', '1.04']); // crossed
  assert.equal((await r.feed.snapshot()).quotes[0]!.bid, '1.00');
  r.live.quotes.set('BTCUSDT', ['1.02', '1.03']); // +2 %: normal
  const q = (await r.feed.snapshot()).quotes[0]!;
  assert.deepEqual([q.bid, q.direction], ['1.02', 'up']);
});

test('feed: provider outage → last prices go stale, then trading refuses; breaker stops hammering; recovers', async () => {
  const r = rig([sym({ symbol: 'BTCUSD', provider: 'binance', sourceSymbol: 'BTCUSDT' })]);
  r.live.quotes.set('BTCUSDT', ['100.00', '100.01']);
  assert.equal((await r.feed.tradeCheck('BTCUSD', 'open')).ok, true);
  r.live.fail = true;
  for (let i = 0; i < 3; i++) { r.tick(1_000); await r.feed.snapshot(); }
  const calls = r.live.calls;
  r.tick(1_000); await r.feed.snapshot();
  assert.equal(r.live.calls, calls, 'breaker open: no call');
  r.tick(2_000);
  const s = await r.feed.snapshot();
  assert.equal(s.status, 'stale');
  assert.deepEqual(await r.feed.tradeCheck('BTCUSD', 'open'), { ok: false, reason: 'stale', message: 'Prices are delayed. Please try again shortly.' });
  const h = (await r.feed.staffSnapshot()).providers.find((p) => p.id === 'binance')!;
  assert.equal(h.breaker, 'open');
  r.live.fail = false; r.tick(11_000);
  assert.equal((await r.feed.snapshot()).status, 'live');
});

test('trading switches: market pause > symbol off > symbol paused > close only; settings unreadable = paused', async () => {
  const r = rig([sym({ symbol: 'BTCUSD', provider: 'binance', sourceSymbol: 'BTCUSDT' })]);
  r.live.quotes.set('BTCUSDT', ['100.00', '100.01']);
  const ok = await r.feed.tradeCheck('BTCUSD', 'open');
  assert.ok(ok.ok && ok.bid === '100.00' && ok.ask === '100.01' && ok.bidPoints === 10_000);
  const s0 = r.state.symbols[0]!;
  const reason = async (intent: 'open' | 'close' = 'open') => { const c = await r.feed.tradeCheck('BTCUSD', intent); return c.ok ? 'ok' : c.reason; };
  r.state.symbols[0] = { ...s0, tradeMode: 'close_only' };
  assert.deepEqual([await reason('open'), await reason('close')], ['close_only', 'ok']);
  r.state.symbols[0] = { ...s0, tradeMode: 'paused' };
  assert.deepEqual([await reason('open'), await reason('close')], ['symbol_paused', 'symbol_paused']);
  r.state.symbols[0] = { ...s0, enabled: false };
  assert.equal(await reason('close'), 'disabled');
  r.state.symbols[0] = s0;
  r.state.settings = { ...r.state.settings, tradingPaused: true, pauseReason: 'news' };
  assert.equal(await reason('close'), 'market_paused');
  assert.equal((await r.feed.snapshot()).tradingPaused, true);
  assert.equal((await r.feed.snapshot()).quotes[0]!.trade, 'paused', 'every symbol shows paused');
  r.state.settings = { ...r.state.settings, tradingPaused: false, pauseReason: null };
  r.state.ok = false;
  assert.equal(await reason(), 'market_paused', 'fail safe');
  r.state.ok = true;
  assert.equal(await reason(), 'ok');
  assert.equal((await r.feed.tradeCheck('NOPE', 'open')).ok, false);
  assert.equal((await r.feed.tradeCheck('__proto__', 'open')).ok, false);
});

test('feed: many viewers share one provider call per interval', async () => {
  const r = rig([sym({ symbol: 'BTCUSD', provider: 'binance', sourceSymbol: 'BTCUSDT' })]);
  r.live.quotes.set('BTCUSDT', ['100.00', '100.01']);
  const feed = new MarketFeed({ config: { state: async () => r.state } as unknown as MarketConfigService, providers: [r.live], production: false, minIntervalMs: 1_000, now: () => 5 });
  await Promise.all(Array.from({ length: 50 }, () => feed.snapshot()));
  assert.equal(r.live.calls, 1);
});

test('feed: screens get the last prices at once while newer ones load; orders always wait for fresh ones', async () => {
  const r = rig([sym({ symbol: 'BTCUSD', provider: 'binance', sourceSymbol: 'BTCUSDT' })]);
  r.live.quotes.set('BTCUSDT', ['100.00', '100.01']);
  let t = 5;
  const feed = new MarketFeed({ config: { state: async () => r.state } as unknown as MarketConfigService, providers: [r.live], production: false, minIntervalMs: 1_000, now: () => t });
  const first = await feed.snapshot(); // nothing yet: waits for the first fetch
  assert.equal(first.quotes[0]?.bid, '100.00');
  r.live.quotes.set('BTCUSDT', ['101.00', '101.01']);
  t += 2_000;
  const quick = await feed.snapshot(); // answers with what it has; the newer price loads in the background
  assert.equal(quick.quotes[0]?.bid, '100.00');
  await new Promise((res) => setTimeout(res, 20));
  assert.equal((await feed.snapshot()).quotes[0]?.bid, '101.00');
  r.live.quotes.set('BTCUSDT', ['102.00', '102.01']);
  t += 2_000;
  const order = await feed.tradeCheck('BTCUSD', 'open');
  assert.ok(order.ok && order.bidPoints === 10_200, 'an order never uses an old price');
  // Nobody looked for longer than the stale limit (5 s): the next screen waits for fresh prices instead of
  // showing the old ones as delayed.
  r.live.quotes.set('BTCUSDT', ['103.00', '103.01']);
  t += 60_000;
  const after = await feed.snapshot();
  assert.equal(after.quotes[0]?.bid, '103.00');
  assert.equal(after.status, 'live');
});

test('feed: one-minute bars of the customer bid; hidden or unknown symbols give nothing', async () => {
  const r = rig([sym({ symbol: 'BTCUSD', provider: 'binance', sourceSymbol: 'BTCUSDT' }), sym({ symbol: 'ETHUSD', provider: 'binance', sourceSymbol: 'ETHUSDT', enabled: false })]);
  r.tick(1_020_000 - 1_000_000); // start of a minute
  for (const [bid, step] of [['100.00', 0], ['105.00', 10_000], ['95.00', 20_000], ['101.00', 29_000], ['102.00', 2_000]] as const) {
    r.tick(step);
    r.live.quotes.set('BTCUSDT', [bid, (Number(bid) + 0.01).toFixed(2)]);
    await r.feed.snapshot();
  }
  const c = await r.feed.candles('BTCUSD');
  assert.ok(c);
  assert.equal(c!.candles.length, 2);
  assert.deepEqual({ ...c!.candles[0]!, t: 0 }, { t: 0, o: 10_000, h: 10_500, l: 9_500, c: 10_100 });
  assert.equal(c!.candles[1]!.o, 10_200);
  assert.equal(await r.feed.candles('ETHUSD'), null, 'hidden symbol');
  assert.equal(await r.feed.candles('__proto__'), null);
});

test('config without a database: shipped symbols; checks refuse bad input', async () => {
  const c = new MarketConfigService({ query: null, providers: ['binance', 'demo'] });
  const st = await c.state();
  assert.equal(st.symbols.length, DEFAULT_SYMBOLS.length);
  assert.equal(st.settings.tradingPaused, false);
  const good = { symbol: 'sol usd', name: 'Solana', category: 'crypto', provider: 'binance', sourceSymbol: 'solusdt', digits: '2', markupPoints: '1,000', minSpreadPoints: '0', tradeMode: 'open', sortOrder: '5', enabled: 'on' };
  assert.equal(c.check(good).ok, false, 'space in symbol');
  const ok = c.check({ ...good, symbol: 'solusd' });
  assert.ok(ok.ok && ok.value.symbol === 'SOLUSD' && ok.value.sourceSymbol === 'SOLUSDT' && ok.value.markupPoints === 1000 && ok.value.enabled);
  const bad: [string, unknown][] = [['name', '<b>x</b>'], ['name', 'a'], ['name', 'Sol‮ana'], ['category', 'casino'], ['provider', 'evil'], ['sourceSymbol', 'SOL/USDT'],
    ['digits', '9'], ['digits', '-1'], ['digits', '2.5'], ['markupPoints', '-5'], ['markupPoints', '1e9'], ['markupPoints', '100000001'], ['minSpreadPoints', 'x'], ['tradeMode', 'yolo'], ['sortOrder', '10001']];
  for (const [k, v] of bad) assert.equal(c.check({ ...good, symbol: 'SOLUSD', [k]: v }).ok, false, `${k}=${String(v)}`);
  assert.deepEqual(await c.save('x', 'add', good), { ok: false, message: 'The market settings need the database.' });
});

test('demo provider: reproducible, all requested symbols, decimals', async () => {
  const a = new DemoProvider({ seed: 's', now: () => 1 }), b = new DemoProvider({ seed: 's', now: () => 1 });
  const qa = await a.fetch(['GBPUSD', 'USDJPY', 'NEWONE']), qb = await b.fetch(['GBPUSD', 'USDJPY', 'NEWONE']);
  assert.deepEqual(qa, qb);
  assert.deepEqual(qa.map((q) => q.source), ['GBPUSD', 'USDJPY', 'NEWONE']);
  for (const q of qa) assert.ok(/^\d+\.\d{8}$/.test(q.bid) && q.bid < q.ask);
  await assert.rejects(new DemoProvider({ mode: () => 'down' }).fetch(['GBPUSD']));
});
