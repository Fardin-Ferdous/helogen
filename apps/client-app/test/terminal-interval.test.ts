// Change interval parsing and symbol search: normal input, and odd or hostile input (abuse) that must never pick a
// frame we do not offer or throw.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseInterval, describeInterval, opensInterval } from '../lib/terminal/interval.ts';
import { searchSymbols } from '../lib/terminal/symbol-search.ts';

test('interval: TradingView-style text → our frames', () => {
  assert.equal(parseInterval('15'), 15);
  assert.equal(parseInterval('15m'), 15);
  assert.equal(parseInterval('1h'), 60);
  assert.equal(parseInterval('4H'), 240);
  assert.equal(parseInterval('60'), 60);
  assert.equal(parseInterval('1D'), 1_440);
  assert.equal(parseInterval('D'), 1_440);
  assert.equal(parseInterval('1W'), 10_080);
  assert.equal(parseInterval('W'), 10_080);
  assert.equal(parseInterval('1M'), 43_200);
  assert.equal(parseInterval(' 3M '), 3 * 43_200);
  assert.equal(parseInterval('h'), 60, 'a unit alone means 1 of it, as D, W and M do');
});

test('interval: frames we do not offer and hostile text are refused (abuse)', () => {
  for (const bad of ['0', '7', '9999D', '1s', '', ' ', 'x', '1.5h', '-5', '<script>', '15mm', '1e3', '00000000015', 'NaN', '٣']) {
    assert.equal(parseInterval(bad), null, bad);
  }
});

test('interval: description and the keys that open the box', () => {
  assert.deepEqual(describeInterval(15), { n: 15, unit: 'minute' });
  assert.deepEqual(describeInterval(240), { n: 4, unit: 'hour' });
  assert.deepEqual(describeInterval(1_440), { n: 1, unit: 'day' });
  assert.deepEqual(describeInterval(20_160), { n: 2, unit: 'week' });
  assert.deepEqual(describeInterval(6 * 43_200), { n: 6, unit: 'month' });
  assert.equal(opensInterval('5'), true);
  assert.equal(opensInterval('a'), false);
  assert.equal(opensInterval('Enter'), false);
});

const rows = [
  { symbol: 'ETHBTC', name: 'Ethereum / Bitcoin', category: 'crypto' },
  { symbol: 'BTCUSD', name: 'Bitcoin / US Dollar', category: 'crypto' },
  { symbol: 'BTCUSDT', name: 'Bitcoin / Tether', category: 'crypto' },
  { symbol: 'XAUUSD', name: 'Gold / US Dollar', category: 'metals' },
  { symbol: 'EURUSD', name: 'Euro / US Dollar', category: 'forex' },
];

test('symbol search: by symbol or name, symbols starting with the text first, kind filter', () => {
  assert.deepEqual(searchSymbols(rows, 'btc', 'all').map((x) => x.symbol), ['BTCUSD', 'BTCUSDT', 'ETHBTC']);
  assert.deepEqual(searchSymbols(rows, 'BTC/USDT', 'all').map((x) => x.symbol), ['BTCUSDT']);
  assert.deepEqual(searchSymbols(rows, 'gold', 'all').map((x) => x.symbol), ['XAUUSD']);
  assert.deepEqual(searchSymbols(rows, '', 'forex').map((x) => x.symbol), ['EURUSD']);
  assert.equal(searchSymbols(rows, '', 'all').length, 5);
});

test('symbol search: hostile or huge text never throws and never invents a market (abuse)', () => {
  assert.deepEqual(searchSymbols(rows, '.*', 'all').length, 5, 'regex characters are dropped, not run');
  assert.deepEqual(searchSymbols(rows, '<img src=x>', 'all'), []);
  assert.deepEqual(searchSymbols(rows, 'x'.repeat(10_000), 'all'), []);
  assert.deepEqual(searchSymbols(rows, 'btc', 'stocks'), []);
});
