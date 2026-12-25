import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INSTRUMENTS, BY_SYMBOL, SEED, MARKET_CATS, parseChartQuery } from '../lib/public-catalog.ts';

const q = (s: string) => parseChartQuery(new URLSearchParams(s));

test('home page market list: unique symbols, a source per market, no index without a source', () => {
  assert.equal(new Set(INSTRUMENTS.map((i) => i.symbol)).size, INSTRUMENTS.length);
  for (const i of INSTRUMENTS) {
    assert.ok(MARKET_CATS.includes(i.cat), i.symbol);
    assert.ok(/^[A-Z0-9]{3,12}$/.test(i.symbol), i.symbol);
    assert.ok(Number.isInteger(i.digits) && i.digits >= 0 && i.digits <= 8, i.symbol);
    if (i.src === 'sifting') assert.ok(i.venue, `${i.symbol} needs a SiftingIO venue`);
    if (i.src === 'binance') assert.ok(i.symbol.endsWith('USDT') && i.cat === 'crypto', i.symbol);
  }
  // Gold is a commodity on SiftingIO (it is not on its forex venue).
  assert.equal(BY_SYMBOL.get('XAUUSD')?.venue, 'commodities');
  assert.equal(INSTRUMENTS.filter((i) => i.cat === 'indices').length, 0);
  // The stream's first symbols fit the free plan (5 live symbols) and are all listed.
  assert.ok(SEED.length <= 5);
  for (const s of SEED) assert.ok(BY_SYMBOL.has(s), s);
});

test('a chart request names a listed market and a known frame', () => {
  assert.deepEqual(q('symbol=EURUSD&tf=1h'), { ok: true, symbol: 'EURUSD', tf: '1h', since: null });
  assert.deepEqual(q('symbol=BTCUSDT&tf=1M&since=1797030000000'), { ok: true, symbol: 'BTCUSDT', tf: '1M', since: 1797030000000 });
});

test('abuse: unknown markets, odd frames and broken times are refused', () => {
  for (const bad of [
    '', 'symbol=EURUSD', 'tf=1h', 'symbol=eurusd&tf=1h', 'symbol=DOGEUSDT&tf=1h', 'symbol=EUR/USD&tf=1h', 'symbol=EURUSD%00&tf=1h',
    "symbol=EURUSD'--&tf=1h", 'symbol=../../etc&tf=1h', `symbol=${'A'.repeat(13)}&tf=1h`, 'symbol=EURUSD&tf=2h', 'symbol=EURUSD&tf=1d',
    'symbol=EURUSD&tf=1h%20', 'symbol=EURUSD&tf=__proto__', 'symbol=__proto__&tf=1h', 'symbol=constructor&tf=1h',
  ]) {
    const r = q(bad);
    assert.equal(r.ok, false, bad);
    if (!r.ok) assert.equal(r.status, 404, bad);
  }
  for (const bad of ['-1', '1e12', '17970300000.0', '0x1A2B3C4D5E6F', '1797030000000000', '12345', 'now', '', ' 1797030000000']) {
    const r = q(`symbol=EURUSD&tf=1h&since=${encodeURIComponent(bad)}`);
    assert.equal(r.ok, false, bad);
    if (!r.ok) assert.equal(r.status, 400, bad);
  }
});
