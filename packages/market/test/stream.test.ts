/**
 * Live ticks (Binance WebSocket over its REST answer), the OKX backup and the main-then-backup wrapper.
 * Abuse cases: symbols we did not ask for, broken / crossed / oversized messages, out-of-order and future ticks,
 * a silent or closed socket, REST asked too often, a backup answering for something else, both sources down.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BinanceStream, OkxProvider, WithBackup, okxSource, decLess, BINANCE_STREAM_URLS } from '../src/stream.ts';
import type { PriceProvider, ProviderQuote } from '../src/providers.ts';
import type { WsLike } from '../src/twelvedata.ts';

class FakeWs implements WsLike {
  readyState = 0;
  closed = false;
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: unknown) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  constructor(readonly url: string) {}
  send() { /* not used */ }
  close() { this.closed = true; }
  open() { this.readyState = 1; this.onopen?.({}); }
  tick(s: string, b: string, a: string, T?: number) { this.onmessage?.({ data: JSON.stringify({ stream: `${s.toLowerCase()}@bookTicker`, data: { s, b, a, ...(T ? { T } : {}) } }) }); }
  raw(d: unknown) { this.onmessage?.({ data: d }); }
  drop() { this.onclose?.({}); }
}

class FakeRest implements PriceProvider {
  readonly id = 'binance'; readonly label = 'Binance'; readonly live = true;
  calls: string[][] = [];
  fail = false;
  constructor(private readonly at: () => number) {}
  async fetch(s: readonly string[]): Promise<ProviderQuote[]> {
    this.calls.push([...s]);
    if (this.fail) throw new Error('rest down');
    return s.map((x) => ({ source: x, bid: '1.00', ask: '1.01', ts: this.at() }));
  }
}

function setup(market: 'spot' | 'futures' = 'spot') {
  let t = 5_000_000;
  const socks: FakeWs[] = [];
  const rest = new FakeRest(() => t);
  const p = new BinanceStream(rest, { market, now: () => t, ws: (u) => { const w = new FakeWs(u); socks.push(w); return w; } });
  return { p, rest, socks, adv: (ms: number) => { t += ms; }, now: () => t };
}

test('stream: opens one socket for the asked symbols on the fixed host and uses its ticks', async () => {
  const { p, socks, rest } = setup();
  const first = await p.fetch(['BTCUSDT', 'ETHBTC']);
  assert.equal(socks.length, 1);
  assert.equal(socks[0]!.url, `${BINANCE_STREAM_URLS.spot[0]}?streams=btcusdt@bookTicker/ethbtc@bookTicker`);
  assert.deepEqual(first.map((q) => q.bid), ['1.00', '1.00'], 'REST answers while the socket opens');
  socks[0]!.open();
  socks[0]!.tick('BTCUSDT', '47000.10', '47000.20');
  const q = await p.fetch(['BTCUSDT', 'ETHBTC']);
  assert.equal(q.find((x) => x.source === 'BTCUSDT')!.bid, '47000.10');
  assert.equal(rest.calls.length, 1, 'ETHBTC has no tick, but REST is asked at most once a second');
});

test('stream: ignores symbols not asked, bad numbers, crossed books, oversized or broken messages (abuse)', async () => {
  const { p, socks } = setup();
  await p.fetch(['BTCUSDT']);
  const w = socks[0]!; w.open();
  w.tick('DOGEUSDT', '1', '2');
  w.tick('BTCUSDT', '-5', '1');
  w.tick('BTCUSDT', '1e5', '2e5');
  w.tick('BTCUSDT', '10', '9');
  w.raw('{not json');
  w.raw(JSON.stringify({ data: { s: 'BTCUSDT', b: '5', a: '6', pad: 'x'.repeat(20_000) } }));
  w.raw(12345);
  const q = await p.fetch(['BTCUSDT']);
  assert.deepEqual(q.map((x) => [x.source, x.bid]), [['BTCUSDT', '1.00']], 'only the REST price, no bad tick');
});

test('stream: drops out-of-order ticks and never dates a tick in the future', async () => {
  const { p, socks, now } = setup('futures');
  await p.fetch(['XAUUSDT']);
  const w = socks[0]!; w.open();
  w.tick('XAUUSDT', '3700.1', '3700.2', now() + 60_000);
  let q = (await p.fetch(['XAUUSDT']))[0]!;
  assert.equal(q.ts <= now(), true);
  w.tick('XAUUSDT', '3600.1', '3600.2', now() - 1_000);
  q = (await p.fetch(['XAUUSDT']))[0]!;
  assert.equal(q.bid, '3700.1', 'an older tick never replaces a newer one');
});

test('stream: an old tick is not used; REST is asked instead (at most once a second)', async () => {
  const { p, socks, rest, adv } = setup();
  await p.fetch(['BTCUSDT']);
  socks[0]!.open(); socks[0]!.tick('BTCUSDT', '2.00', '2.01');
  adv(1_100);
  assert.equal((await p.fetch(['BTCUSDT']))[0]!.bid, '2.00');
  adv(5_000);
  const n = rest.calls.length;
  assert.equal((await p.fetch(['BTCUSDT']))[0]!.bid, '1.00', 'a silent socket: the 5-second-old tick is replaced by REST');
  await p.fetch(['BTCUSDT']); await p.fetch(['BTCUSDT']);
  assert.equal(rest.calls.length, n + 1);
});

test('stream: a silent or closed socket is opened again with backoff; a new symbol list opens a new socket', async () => {
  const { p, socks, adv } = setup();
  await p.fetch(['BTCUSDT']);
  socks[0]!.open();
  adv(21_000);
  await p.fetch(['BTCUSDT']);
  assert.equal(socks[0]!.closed, true, 'silent for 20 s: dropped');
  assert.equal(socks.length, 1, 'waits before opening again');
  adv(1_100); await p.fetch(['BTCUSDT']);
  assert.equal(socks.length, 2);
  socks[1]!.open(); socks[1]!.drop();
  await p.fetch(['BTCUSDT']);
  assert.equal(socks.length, 2, 'closed by the server: waits (backoff) before opening again');
  adv(2_100); await p.fetch(['BTCUSDT']);
  assert.equal(socks.length, 3);
  socks[2]!.open();
  await p.fetch(['BTCUSDT', 'SOLUSDT']);
  assert.equal(socks[2]!.closed, true);
  assert.match(socks[3]!.url, /btcusdt@bookTicker\/solusdt@bookTicker$/);
});

test('stream: REST and socket both silent → error (so the backup is used); close() ends it for good', async () => {
  const { p, rest, socks } = setup();
  rest.fail = true;
  await assert.rejects(p.fetch(['BTCUSDT']), /rest down/);
  p.close();
  assert.equal(socks[0]!.closed, true);
  await assert.rejects(p.fetch(['BTCUSDT']), /closed/);
});

test('stream: symbols that are not plain codes are never put in the socket address (abuse)', async () => {
  const { p, socks } = setup();
  await p.fetch(['BTCUSDT', 'x/../evil', 'A B', '']);
  assert.equal(socks[0]!.url.endsWith('?streams=btcusdt@bookTicker'), true);
});

test('okxSource maps Binance symbols to OKX markets, and refuses what OKX does not list', () => {
  assert.equal(okxSource('spot', 'BTCUSDT'), 'BTC-USDT');
  assert.equal(okxSource('spot', 'ETHBTC'), 'ETH-BTC');
  assert.equal(okxSource('spot', 'EURUSDT'), null);
  assert.equal(okxSource('futures', 'XAUUSDT'), 'XAU-USDT-SWAP');
  assert.equal(okxSource('futures', 'COPPERUSDT'), 'XCU-USDT-SWAP');
  assert.equal(okxSource('futures', 'NATGASUSDT'), 'NG-USDT-SWAP');
  assert.equal(okxSource('futures', 'CLUSDT'), 'CL-USDT-SWAP');
  assert.equal(okxSource('futures', 'ETHBTC'), null);
  assert.equal(okxSource('spot', 'bad-symbol'), null);
});

test('decLess compares decimals exactly', () => {
  assert.equal(decLess('1.10', '1.1'), false);
  assert.equal(decLess('0.0999', '0.1'), true);
  assert.equal(decLess('12', '3'), false);
});

function okxFetch(body: unknown, status = 200) {
  const urls: string[] = [];
  const f = async (u: string) => { urls.push(u); return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }); };
  return { f, urls };
}

test('okx: reads only asked instruments, refuses crossed or bad prices and error answers (abuse)', async () => {
  let t = 1_797_000_000_000;
  const { f, urls } = okxFetch({ code: '0', data: [
    { instId: 'BTC-USDT', bidPx: '47000.1', askPx: '47000.2', ts: String(t - 500) },
    { instId: 'DOGE-USDT', bidPx: '0.1', askPx: '0.2', ts: String(t) },
    { instId: 'ETH-USDT', bidPx: '10', askPx: '9', ts: String(t) },
    { instId: 'SOL-USDT', bidPx: 'NaN', askPx: '1', ts: String(t) },
  ] });
  const p = new OkxProvider({ fetchImpl: f, now: () => t });
  const q = await p.fetch(['BTC-USDT', 'ETH-USDT', 'SOL-USDT', 'bad id']);
  assert.deepEqual(q, [{ source: 'BTC-USDT', bid: '47000.1', ask: '47000.2', ts: t - 500 }]);
  assert.deepEqual(urls, ['https://www.okx.com/api/v5/market/tickers?instType=SPOT']);
  await p.fetch(['BTC-USDT']);
  assert.equal(urls.length, 1, 'asked again within a second: the last answer is used');
  t += 2_000;
  const err = new OkxProvider({ fetchImpl: okxFetch({ code: '50011', msg: 'too many', data: [] }).f, now: () => t });
  await assert.rejects(err.fetch(['BTC-USDT']));
  const http = new OkxProvider({ fetchImpl: okxFetch('nope', 429).f, now: () => t });
  await assert.rejects(http.fetch(['BTC-USDT']), /429/);
});

class Stub implements PriceProvider {
  readonly live = true;
  asked: string[][] = [];
  constructor(readonly id: string, readonly label: string, private readonly answer: (s: readonly string[]) => ProviderQuote[] | Error) {}
  async fetch(s: readonly string[]) { this.asked.push([...s]); const a = this.answer(s); if (a instanceof Error) throw a; return a; }
}
const q = (source: string, bid = '1') => ({ source, bid, ask: bid, ts: 1 });

test('backup: fills only what the main source has no price for, under the main symbol names', async () => {
  const main = new Stub('binance', 'Binance', () => [q('BTCUSDT', '5')]);
  const okx = new Stub('okx', 'OKX', (s) => s.map((x) => q(x, '6')));
  const p = new WithBackup(main, okx, (s) => okxSource('spot', s), () => 77);
  const got = await p.fetch(['BTCUSDT', 'ETHUSDT', 'EURUSDT']);
  assert.deepEqual(got.map((x) => [x.source, x.bid]), [['BTCUSDT', '5'], ['ETHUSDT', '6']]);
  assert.deepEqual(okx.asked, [['ETH-USDT']], 'EURUSDT has no OKX market: never asked');
  assert.equal(p.backupUsedAt, 77);
  assert.equal(p.id, 'binance');
});

test('backup: main down → backup answers; backup answers for something else → dropped (abuse); both down → main error', async () => {
  const main = new Stub('binance', 'Binance', () => new Error('binance down'));
  const okx = new Stub('okx', 'OKX', () => [q('BTC-USDT', '6'), q('DOGE-USDT', '9')]);
  const p = new WithBackup(main, okx, (s) => okxSource('spot', s));
  assert.deepEqual((await p.fetch(['BTCUSDT'])).map((x) => [x.source, x.bid]), [['BTCUSDT', '6']]);
  const dead = new WithBackup(main, new Stub('okx', 'OKX', () => new Error('okx down')), (s) => okxSource('spot', s));
  await assert.rejects(dead.fetch(['BTCUSDT']), /binance down/);
  const none = new WithBackup(main, okx, () => null);
  await assert.rejects(none.fetch(['EURUSDT']), /binance down/);
});

test('stream: a quiet symbol on a healthy socket stays live for up to a minute, then REST decides', async () => {
  const { p, socks, rest, adv, now } = setup('futures');
  await p.fetch(['XCUUSDT', 'XAUUSDT']);
  const w = socks[0]!; w.open();
  w.tick('XCUUSDT', '5.40', '5.41', now());
  for (let i = 0; i < 10; i++) { adv(2_000); w.tick('XAUUSDT', '3700', '3700.1', now()); }
  let q = (await p.fetch(['XCUUSDT', 'XAUUSDT'])).find((x) => x.source === 'XCUUSDT')!;
  assert.equal(q.bid, '5.40');
  assert.equal(q.ts, now(), 'confirmed as of the last message on the socket');
  for (let i = 0; i < 25; i++) { adv(2_000); w.tick('XAUUSDT', '3700', '3700.1', now()); }
  const n = rest.calls.length;
  q = (await p.fetch(['XCUUSDT', 'XAUUSDT'])).find((x) => x.source === 'XCUUSDT')!;
  assert.equal(q.bid, '1.00', 'unchanged for over a minute: the REST answer is used');
  assert.equal(rest.calls.length, n + 1);
  adv(4_000); // the socket itself goes silent: no confirmation at all
  const before = rest.calls.length;
  await p.fetch(['XCUUSDT', 'XAUUSDT']);
  assert.equal(rest.calls.length, before + 1, 'a silent socket confirms nothing');
});
