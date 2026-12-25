import { test } from 'node:test';
import assert from 'node:assert/strict';
import { units, changeBp, spreadPpm, formatBp, formatPpm, filterQuotes, tabsFor, highlights, groupCards } from '../lib/market-board.ts';

test('prices are read as exact whole numbers; anything odd is refused', () => {
  assert.deepEqual(units('1.08450'), { v: 108450n, scale: 5 });
  assert.deepEqual(units('65000'), { v: 65000n, scale: 0 });
  for (const bad of ['', '-1', '1e9', 'NaN', 'Infinity', '1.2.3', ' 1', '0x10', '1'.repeat(40), null, 12, {}]) assert.equal(units(bad), null, String(bad));
});

test('change since the page opened, in basis points, without float error', () => {
  assert.equal(changeBp({ bid: '100', ask: '100' }, { bid: '101', ask: '101' }), 100);
  assert.equal(changeBp({ bid: '1.10000', ask: '1.10002' }, { bid: '1.10000', ask: '1.10002' }), 0);
  assert.equal(changeBp({ bid: '0.1', ask: '0.2' }, { bid: '0.15', ask: '0.25' }), 3333);
  assert.equal(changeBp({ bid: '200', ask: '200' }, { bid: '190', ask: '190' }), -500);
  assert.equal(changeBp({ bid: '0', ask: '0' }, { bid: '1', ask: '1' }), null);
  assert.equal(changeBp({ bid: 'x', ask: '1' }, { bid: '1', ask: '1' }), null);
});

test('spread as a share of price; crossed or broken prices give nothing', () => {
  assert.equal(spreadPpm({ bid: '99.5', ask: '100.5' }), 10_000);
  assert.equal(spreadPpm({ bid: '1.08450', ask: '1.08452' }), 18);
  assert.equal(spreadPpm({ bid: '47227.59', ask: '47227.60' }), 0);
  assert.equal(spreadPpm({ bid: '101', ask: '100' }), null);
  assert.equal(spreadPpm({ bid: '<script>', ask: '1' }), null);
  assert.equal(formatPpm(18), '0.0018%');
  assert.equal(formatPpm(10_000), '1.0000%');
  assert.equal(formatPpm(-1), '—');
});

test('basis points read as a percent', () => {
  assert.equal(formatBp(125), '+1.25%');
  assert.equal(formatBp(-4), '-0.04%');
  assert.equal(formatBp(0), '0.00%');
  assert.equal(formatBp(null), '—');
  assert.equal(formatBp(Number.NaN), '—');
});

const Q = [
  { symbol: 'BTCUSD', name: 'Bitcoin / US Dollar', bid: '100', ask: '101', category: 'crypto' },
  { symbol: 'EURUSD', name: 'Euro / US Dollar', bid: '1.1', ask: '1.1001', category: 'forex' },
  { symbol: 'XAUUSD', name: 'Gold / US Dollar', bid: '2000', ask: '2001', category: 'metals', stale: true },
];

test('filter by tab and plain-text search; unknown tabs and hostile text are harmless', () => {
  assert.deepEqual(filterQuotes(Q, 'crypto', '').map((q) => q.symbol), ['BTCUSD']);
  assert.deepEqual(filterQuotes(Q, 'all', 'euro').map((q) => q.symbol), ['EURUSD']);
  assert.deepEqual(filterQuotes(Q, 'all', '  gold ').map((q) => q.symbol), ['XAUUSD']);
  assert.equal(filterQuotes(Q, '__proto__', '').length, 3);
  assert.equal(filterQuotes(Q, 'all', '.*').length, 0);
  assert.equal(filterQuotes(Q, 'all', '(((((').length, 0);
  assert.equal(filterQuotes(Q, 'all', 'x'.repeat(10_000)).length, 0);
  assert.deepEqual(tabsFor(Q), ['all', 'crypto', 'forex', 'metals']);
});

test('overview cards: up, down and lowest spread; stale prices left out', () => {
  const first = new Map([['BTCUSD', { bid: '90', ask: '91' }], ['EURUSD', { bid: '1.2', ask: '1.2001' }], ['XAUUSD', { bid: '1', ask: '1' }]]);
  const h = highlights(Q, first);
  assert.deepEqual(h.up.map((p) => p.symbol), ['BTCUSD']);
  assert.deepEqual(h.down.map((p) => p.symbol), ['EURUSD']);
  assert.equal(h.tight[0]!.symbol, 'EURUSD');
  assert.ok(!h.tight.some((p) => p.symbol === 'XAUUSD'));
  assert.deepEqual(highlights([], new Map()), { up: [], down: [], tight: [] });
});

test('market groups: only that market, biggest moves either way, stale prices never count, odd group gives nothing', () => {
  const q = (symbol: string, category: string, bid: string, ask: string, stale = false) => ({ symbol, name: symbol, category, bid, ask, stale });
  const quotes = [
    q('EURUSD', 'forex', '1.1000', '1.1002'), q('GBPUSD', 'forex', '1.2600', '1.2601'), q('USDJPY', 'forex', '150.00', '150.10', true),
    q('BTCUSD', 'crypto', '100', '101'),
  ];
  const first = new Map([['EURUSD', { bid: '1.0890', ask: '1.0892' }], ['GBPUSD', { bid: '1.2700', ask: '1.2701' }], ['USDJPY', { bid: '100', ask: '100' }]]);
  const g = groupCards(quotes, first, 'forex');
  assert.deepEqual(g.prices.map((x) => x.symbol), ['EURUSD', 'GBPUSD', 'USDJPY']);
  assert.deepEqual(g.moves.map((x) => x.symbol), ['EURUSD', 'GBPUSD']); // +1.01% then -0.78%; stale USDJPY left out
  assert.ok(g.moves[0]!.bp > 0 && g.moves[1]!.bp < 0);
  assert.deepEqual(g.tight.map((x) => x.symbol), ['GBPUSD', 'EURUSD']);
  assert.deepEqual(groupCards(quotes, first, '__proto__'), { prices: [], moves: [], tight: [] });
  assert.equal(groupCards(quotes, first, 'forex', 1).prices.length, 1);
});
