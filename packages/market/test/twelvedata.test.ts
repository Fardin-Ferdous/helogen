/**
 * Twelve Data streaming provider against a fake WebSocket: key only in a header, symbol mapping, only asked symbols,
 * bad numbers, crossed prices, oversized or broken messages, refused symbols not asked again, reconnect with backoff,
 * a silent connection replaced, close() ends it for good, and the runtime closing the old stream when the key changes.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TwelveDataProvider, twelveSymbol, TWELVEDATA_WS, type WsLike } from '../src/twelvedata.ts';
import { SwitchableProvider } from '../src/runtime.ts';

const KEY = 'abcdef0123456789abcdef0123456789';

class FakeWs implements WsLike {
  readyState = 0;
  sent: unknown[] = [];
  closed = false;
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: unknown) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  constructor(readonly url: string, readonly headers: Record<string, string>) {}
  send(d: string) { this.sent.push(JSON.parse(d)); }
  close() { this.closed = true; }
  open() { this.readyState = 1; this.onopen?.({}); }
  msg(m: unknown) { this.onmessage?.({ data: typeof m === 'string' ? m : JSON.stringify(m) }); }
  drop() { this.onclose?.({}); }
}

function setup() {
  let t = 1_000_000;
  const socks: FakeWs[] = [];
  const p = new TwelveDataProvider({ apiKey: KEY, timers: false, now: () => t, ws: (u, h) => { const w = new FakeWs(u, h); socks.push(w); return w; } });
  return { p, socks, tick: (ms: number) => { t += ms; }, now: () => t };
}
const price = (symbol: string, extra: Record<string, unknown>, ts = 1_000) => ({ event: 'price', symbol, timestamp: ts, ...extra });

test('symbol mapping: pairs get a slash, stocks and indices stay as they are', () => {
  assert.equal(twelveSymbol('EURUSD'), 'EUR/USD');
  assert.equal(twelveSymbol('XAUUSD'), 'XAU/USD');
  assert.equal(twelveSymbol('BTCUSDT'), 'BTC/USDT');
  assert.equal(twelveSymbol('ETHBTC'), 'ETH/BTC');
  assert.equal(twelveSymbol('USDJPY'), 'USD/JPY');
  assert.equal(twelveSymbol('AAPL'), 'AAPL');
  assert.equal(twelveSymbol('SPX'), 'SPX');
  assert.equal(twelveSymbol('EUR/USD'), null, 'only letters and digits come in');
  assert.equal(twelveSymbol('a,b'), null);
});

test('bad keys are refused before anything opens', () => {
  for (const k of ['', 'short', 'has space 1234567890', 'x'.repeat(65), 'key\u0000withnull123456']) assert.throws(() => new TwelveDataProvider({ apiKey: k, ws: () => { throw new Error('no'); } }));
});

test('the key travels only in the header; subscribe after open; prices with and without bid/ask', async () => {
  const { p, socks } = setup();
  assert.deepEqual(await p.fetch(['EURUSD', 'AAPL']), [], 'connecting: no price yet, no error');
  const ws = socks[0]!;
  assert.equal(ws.url, TWELVEDATA_WS);
  assert.ok(!ws.url.includes(KEY));
  assert.deepEqual(ws.headers, { 'X-TD-APIKEY': KEY });
  ws.open();
  assert.deepEqual(ws.sent, [{ action: 'subscribe', params: { symbols: 'EUR/USD,AAPL' } }]);
  ws.msg(price('EUR/USD', { price: 1.0845, bid: 1.08445, ask: 1.08455 }));
  ws.msg(price('AAPL', { price: '201.5' }));
  const q = await p.fetch(['EURUSD', 'AAPL']);
  assert.deepEqual(q.map((x) => [x.source, x.bid, x.ask, x.ts]), [['EURUSD', '1.08445', '1.08455', 1_000_000], ['AAPL', '201.5', '201.5', 1_000_000]]);
  // asking again does not subscribe again; a new symbol is added on its own
  await p.fetch(['EURUSD', 'AAPL', 'XAUUSD']);
  assert.deepEqual(ws.sent.at(-1), { action: 'subscribe', params: { symbols: 'XAU/USD' } });
  assert.equal(ws.sent.length, 2);
});

test('hostile or broken messages change nothing', async () => {
  const { p, socks } = setup();
  await p.fetch(['EURUSD']);
  const ws = socks[0]!; ws.open();
  ws.msg(price('EUR/USD', { price: 1.08, bid: 1.08, ask: 1.081 }));
  const bad = [
    price('GBP/USD', { price: 1.27 }), // not asked for
    price('EUR/USD', { price: -1 }),
    price('EUR/USD', { price: '1e3' }),
    price('EUR/USD', { price: 'NaN' }),
    price('EUR/USD', { bid: 1.09, ask: 1.08 }), // crossed
    price('EUR/USD', { price: 0 }),
    price('EUR/USD', { price: 1.5 }, 10), // older than what we have
    { event: 'price', symbol: { toString: 1 }, price: 2 },
    'not json',
    JSON.stringify(price('EUR/USD', { price: 9, pad: 'x'.repeat(70_000) })), // too big
    null, [], 42,
  ];
  for (const b of bad) ws.msg(b);
  ws.onmessage?.({ data: new Uint8Array([1, 2]) });
  const [q] = await p.fetch(['EURUSD']);
  assert.deepEqual([q!.bid, q!.ask], ['1.08', '1.081']);
  assert.equal((await p.fetch(['GBPUSD'])).length, 0);
});

test('a future timestamp is clamped to now', async () => {
  const { p, socks, now } = setup();
  await p.fetch(['EURUSD']);
  socks[0]!.open();
  socks[0]!.msg(price('EUR/USD', { price: 1.08 }, now() / 1000 + 3600));
  const [q] = await p.fetch(['EURUSD']);
  assert.equal(q!.ts, now());
});

test('refused symbols are not asked for again for 10 minutes', async () => {
  const { p, socks, tick } = setup();
  await p.fetch(['EURUSD', 'NOPE']);
  const ws = socks[0]!; ws.open();
  ws.msg({ event: 'subscribe-status', status: 'error', success: [{ symbol: 'EUR/USD' }], fails: [{ symbol: 'NOPE' }, { symbol: 'NOT/ASKED' }, 'junk'] });
  await p.fetch(['EURUSD', 'NOPE']);
  assert.equal(ws.sent.length, 1, 'no new subscribe');
  for (let i = 0; i < 25; i++) { tick(25_000); ws.msg({ event: 'heartbeat', status: 'ok' }); await p.fetch(['EURUSD', 'NOPE']); }
  assert.equal(socks.length, 1, 'heartbeat answers keep the connection');
  assert.deepEqual(ws.sent.at(-1), { action: 'subscribe', params: { symbols: 'NOPE' } });
  assert.equal(ws.sent.length, 2);
});

test('a dropped connection reconnects with growing backoff and subscribes again; last prices kept meanwhile', async () => {
  const { p, socks, tick } = setup();
  await p.fetch(['EURUSD']);
  socks[0]!.open();
  socks[0]!.msg(price('EUR/USD', { price: 1.08 }));
  socks[0]!.drop();
  assert.equal(socks[0]!.closed, true);
  assert.equal((await p.fetch(['EURUSD'])).length, 1, 'last price still there (the feed marks it stale by age)');
  assert.equal(socks.length, 1, 'waits 1 s before trying again');
  tick(1_001);
  await p.fetch(['EURUSD']);
  assert.equal(socks.length, 2);
  socks[1]!.drop();
  tick(1_001);
  await p.fetch(['EURUSD']);
  assert.equal(socks.length, 2, 'second wait is 2 s');
  tick(1_000);
  await p.fetch(['EURUSD']);
  assert.equal(socks.length, 3);
  socks[2]!.open();
  assert.deepEqual(socks[2]!.sent, [{ action: 'subscribe', params: { symbols: 'EUR/USD' } }]);
  // events from an old socket are ignored
  socks[0]!.msg(price('EUR/USD', { price: 5 }, 2_000));
  assert.equal((await p.fetch(['EURUSD']))[0]!.bid, '1.08');
});

test('a connection silent for 30 s is replaced; a socket that never opens becomes an error after 15 s', async () => {
  const { p, socks, tick } = setup();
  await p.fetch(['EURUSD']);
  socks[0]!.open();
  tick(30_001);
  await p.fetch(['EURUSD']);
  assert.equal(socks[0]!.closed, true);
  assert.equal(socks.length, 2);
  tick(15_001);
  await assert.rejects(p.fetch(['EURUSD']), /not connected/);
});

test('errors never carry the key', async () => {
  const p = new TwelveDataProvider({ apiKey: KEY, timers: false, ws: () => { throw new Error(`boom ${KEY}`); } });
  await assert.rejects(p.fetch(['EURUSD']), (e: Error) => !e.message.includes(KEY));
});

test('close() ends the stream for good; the runtime closes the old stream when the key changes', async () => {
  const { p, socks } = setup();
  await p.fetch(['EURUSD']);
  socks[0]!.open();
  p.close();
  assert.equal(socks[0]!.closed, true);
  await assert.rejects(p.fetch(['EURUSD']));

  const made: { closed: boolean }[] = [];
  let sig = 'a';
  const sw = new SwitchableProvider('twelvedata', 'Twelve Data', async () => (sig ? { sig, make: () => { const x = { closed: false, id: 'x', label: 'x', live: true, fetch: async () => [], close() { this.closed = true; } }; made.push(x); return x; } } : null));
  await sw.fetch(['EURUSD']);
  sig = 'b';
  await sw.fetch(['EURUSD']);
  assert.deepEqual(made.map((m) => m.closed), [true, false]);
  sig = '';
  await assert.rejects(sw.fetch(['EURUSD']), /not connected/);
  assert.deepEqual(made.map((m) => m.closed), [true, true]);
});
