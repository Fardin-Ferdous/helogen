/** Demo price feed: exact decimals, stale flag, circuit breaker, outage behaviour (Phase 3 gate). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DemoSource, PriceFeed, CircuitBreaker, BreakerOpenError, pointsToDecimal, INSTRUMENTS, type DemoMode, type PriceSource } from '../src/feed.ts';

test('points become exact decimal strings', () => {
  assert.equal(pointsToDecimal(108_450, 5), '1.08450');
  assert.equal(pointsToDecimal(7, 5), '0.00007');
  assert.equal(pointsToDecimal(151_230, 3), '151.230');
  assert.equal(pointsToDecimal(42, 0), '42');
  assert.equal(pointsToDecimal(-5, 2), '-0.05');
  assert.throws(() => pointsToDecimal(1.5, 2));
});

function rig(mode: DemoMode = 'ok') {
  let now = 1_000_000;
  let m: DemoMode = mode;
  const breaker = new CircuitBreaker({ now: () => now, threshold: 3, cooldownMs: 10_000, timeoutMs: 200 });
  const feed = new PriceFeed(new DemoSource({ seed: 't', now: () => now, mode: () => m, slowMs: 1_000 }), { now: () => now, staleAfterMs: 5_000, minIntervalMs: 0, breaker });
  return { feed, breaker, tick: (ms: number) => { now += ms; }, set: (x: DemoMode) => { m = x; } };
}

test('live feed: all instruments, bid below ask, decimals match digits', async () => {
  const { feed, tick } = rig();
  const s1 = await feed.snapshot();
  assert.equal(s1.status, 'live');
  assert.equal(s1.quotes.length, INSTRUMENTS.length);
  for (const q of s1.quotes) {
    const inst = INSTRUMENTS.find((i) => i.symbol === q.symbol)!;
    assert.equal(q.bid.split('.')[1]?.length ?? 0, inst.digits);
    assert.ok(Number(q.ask) > Number(q.bid));
  }
  tick(1000);
  const s2 = await feed.snapshot();
  assert.ok(s2.quotes.some((q) => q.direction !== 'flat'), 'prices move');
});

test('outage: last prices stay but turn stale after 5 seconds; with nothing cached it is "down"', async () => {
  const { feed, tick, set } = rig();
  await feed.snapshot();
  set('down');
  tick(1000);
  assert.equal((await feed.snapshot()).status, 'live', 'a 1-second blip is not stale yet');
  tick(5000);
  const s = await feed.snapshot();
  assert.equal(s.status, 'stale');
  assert.ok(s.quotes.every((q) => q.stale));
  const cold = rig('down');
  const d = await cold.feed.snapshot();
  assert.deepEqual([d.status, d.quotes.length], ['down', 0]);
});

test('frozen source (prices stop changing) is detected as stale', async () => {
  const { feed, tick, set } = rig();
  await feed.snapshot();
  set('frozen');
  tick(1000); await feed.snapshot();
  tick(6000);
  assert.equal((await feed.snapshot()).status, 'stale');
});

test('circuit breaker: opens after 3 failures, waits, allows one trial, closes on success', async () => {
  let now = 0;
  const b = new CircuitBreaker({ now: () => now, threshold: 3, cooldownMs: 10_000, timeoutMs: 100 });
  let calls = 0;
  const failing = async () => { calls++; throw new Error('x'); };
  for (let i = 0; i < 3; i++) await assert.rejects(b.call(failing));
  assert.equal(b.state, 'open');
  await assert.rejects(b.call(failing), BreakerOpenError);
  assert.equal(calls, 3, 'no call reaches the broken source while open');
  now += 10_000;
  assert.equal(b.state, 'half-open');
  await assert.rejects(b.call(failing));
  assert.equal(b.state, 'open', 'failed trial opens it again');
  now += 10_000;
  assert.equal(await b.call(async () => 'ok'), 'ok');
  assert.equal(b.state, 'closed');
});

test('slow source times out instead of hanging the page', async () => {
  const { feed, set } = rig();
  await feed.snapshot();
  set('slow');
  const t0 = Date.now();
  const s = await feed.snapshot();
  assert.ok(Date.now() - t0 < 900, 'answered within the 200 ms timeout, not the 1 s delay');
  assert.ok(s.quotes.length > 0, 'still shows the last prices');
});

test('nonsense prices from a source are never shown', async () => {
  const bad: PriceSource = { fetch: async () => [
    { symbol: 'EURUSD', bidPoints: 0, askPoints: 5, ts: 1 },
    { symbol: 'GBPUSD', bidPoints: 10, askPoints: 9, ts: 1 },
    { symbol: 'XAUUSD', bidPoints: 1.5, askPoints: 2, ts: 1 },
    { symbol: 'FAKE', bidPoints: 1, askPoints: 2, ts: 1 },
    { symbol: 'USDJPY', bidPoints: 151_000, askPoints: 151_003, ts: 1 },
  ] };
  const feed = new PriceFeed(bad, { now: () => 1, minIntervalMs: 0 });
  const s = await feed.snapshot();
  assert.deepEqual(s.quotes.map((q) => q.symbol), ['USDJPY']);
});

test('many viewers at once share one source call', async () => {
  let calls = 0;
  const src: PriceSource = { fetch: async () => { calls++; await new Promise((r) => setTimeout(r, 20)); return [{ symbol: 'EURUSD', bidPoints: 100_000, askPoints: 100_002, ts: Date.now() }]; } };
  const feed = new PriceFeed(src, { minIntervalMs: 1_000 });
  await Promise.all(Array.from({ length: 50 }, () => feed.snapshot()));
  assert.equal(calls, 1);
});
