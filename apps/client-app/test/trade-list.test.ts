// Markets trading list (owner 2026-12-13): tabs, search, sorting, day change and favourites.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arrange, dayChangeBp, dayPoints, displayName, displaySymbol, isFavList, isTlTab, moveFav, nextSort, toggleFav, toPoints, type DaySeries, type TlContext } from '../lib/trade-list.ts';

const Q = [
  { symbol: 'BTCUSD', name: 'Bitcoin / US Dollar', category: 'crypto', bid: '47690.75', ask: '47700.00' },
  { symbol: 'EURUSD', name: 'Euro / US Dollar', category: 'forex', bid: '1.07836', ask: '1.07840' },
  { symbol: 'USDJPY', name: 'US Dollar / Japanese Yen', category: 'forex', bid: '161.360', ask: '161.370' },
  { symbol: 'XAUUSD', name: 'Gold / US Dollar', category: 'metals', bid: '3731.78', ask: '3732.00' },
  { symbol: 'USOIL', name: 'Crude Oil', category: 'energy', bid: '76.35', ask: '76.40', stale: true },
];
const day: Record<string, DaySeries> = {
  BTCUSD: { digits: 2, open: 4760000, closes: [4760000, 4765000] },
  EURUSD: { digits: 5, open: 107600, closes: [107600] },
  USDJPY: { digits: 3, open: 161570, closes: [161570] },
  XAUUSD: { digits: 2, open: null, closes: [373000] },
  USOIL: { digits: 2, open: 8000, closes: [8000] },
};
const ctx = (o: Partial<TlContext> = {}): TlContext => ({ favs: [], popular: [], day, search: '', sort: 'default', ...o });

test('trade list: display symbol and name', () => {
  assert.equal(displaySymbol('BTCUSD', 'crypto'), 'BTC');
  assert.equal(displaySymbol('XAUUSD', 'metals'), 'XAU/USD');
  assert.equal(displaySymbol('EURUSD', 'forex'), 'EUR/USD');
  assert.equal(displaySymbol('USOIL', 'energy'), 'USOIL');
  assert.equal(displayName('Bitcoin / US Dollar'), 'Bitcoin vs US Dollar');
  assert.equal(displayName('Crude Oil'), 'Crude Oil');
});

test('trade list: prices to points and the daily change from the day open only', () => {
  assert.equal(toPoints('1.07836', 5), 107836);
  assert.equal(toPoints('161.36', 3), 161360);
  assert.equal(toPoints('47690.759', 2), 4769075);
  assert.equal(toPoints('abc', 2), null);
  assert.equal(toPoints('1e5', 2), null);
  assert.equal(toPoints('1.0', 9), null);
  assert.equal(dayChangeBp('47690.75', day.BTCUSD), 19);
  assert.equal(dayChangeBp('161.360', day.USDJPY), -12);
  assert.equal(dayChangeBp('3731.78', day.XAUUSD), null, 'no known day open: no change is claimed');
  assert.equal(dayChangeBp('1.0', undefined), null);
  assert.deepEqual(dayPoints('47690.75', day.BTCUSD), [4760000, 4765000, 4769075]);
  assert.deepEqual(dayPoints('junk', day.BTCUSD), [4760000, 4765000]);
  assert.deepEqual(dayPoints('1', undefined), []);
});

test('trade list: each tab, search and sort', () => {
  assert.deepEqual(arrange(Q, 'favorites', ctx({ favs: ['XAUUSD', 'NOPE', 'BTCUSD'] })).map((q) => q.symbol), ['XAUUSD', 'BTCUSD']);
  assert.deepEqual(arrange(Q, 'most', ctx({ popular: ['XAUUSD', 'EURUSD', 'GBPUSD'] })).map((q) => q.symbol), ['XAUUSD', 'EURUSD']);
  // Movers: biggest move either way first; no day open (XAUUSD) and old prices (USOIL) are left out.
  assert.deepEqual(arrange(Q, 'movers', ctx()).map((q) => q.symbol), ['EURUSD', 'BTCUSD', 'USDJPY']);
  assert.deepEqual(arrange(Q, 'majors', ctx()).map((q) => q.symbol), ['EURUSD', 'USDJPY']);
  assert.deepEqual(arrange(Q, 'majors', ctx({ sort: 'change' })).map((q) => q.symbol), ['EURUSD', 'USDJPY']);
  assert.deepEqual(arrange(Q, 'metals', ctx()).map((q) => q.symbol), ['XAUUSD']);
  assert.deepEqual(arrange(Q, 'energy', ctx()).map((q) => q.symbol), ['USOIL']);
  assert.deepEqual(arrange(Q, 'majors', ctx({ search: 'eur/usd' })).map((q) => q.symbol), ['EURUSD']);
  // A search looks across every market, whatever tab is open.
  assert.deepEqual(arrange(Q, 'metals', ctx({ search: 'btc' })).map((q) => q.symbol), ['BTCUSD']);
  assert.equal(arrange(Q, 'favorites', ctx({ search: 'usd' })).length, 4, 'every market with usd in its symbol or name');
  assert.deepEqual(arrange(Q, 'crypto', ctx({ search: 'bitcoin' })).map((q) => q.symbol), ['BTCUSD']);
  assert.deepEqual(arrange(Q, 'crypto', ctx({ search: '<script>' })).map((q) => q.symbol), []);
  assert.deepEqual(arrange(Q, 'majors', ctx({ sort: 'name' })).map((q) => q.symbol), ['EURUSD', 'USDJPY']);
  assert.equal(nextSort('default'), 'change');
  assert.equal(nextSort('name'), 'default');
  assert.ok(isTlTab('movers'));
  assert.ok(!isTlTab('admin'));
});

test('trade list: favourites add, remove, move, and stored lists are checked', () => {
  assert.deepEqual(toggleFav([], 'BTCUSD'), ['BTCUSD']);
  assert.deepEqual(toggleFav(['BTCUSD'], 'BTCUSD'), []);
  assert.deepEqual(toggleFav(['BTCUSD'], 'bad symbol!'), ['BTCUSD']);
  assert.equal(toggleFav(Array.from({ length: 40 }, (_, i) => `S${String(i).padStart(3, '0')}`), 'BTCUSD').length, 40);
  assert.deepEqual(moveFav(['A1X', 'B2X', 'C3X'], 'B2X', -1), ['B2X', 'A1X', 'C3X']);
  assert.deepEqual(moveFav(['A1X', 'B2X'], 'A1X', -1), ['A1X', 'B2X']);
  assert.deepEqual(moveFav(['A1X', 'B2X'], 'ZZZ', 1), ['A1X', 'B2X']);
  assert.ok(isFavList(['BTCUSD', 'XAUUSD']));
  assert.ok(!isFavList(['BTCUSD', '<img>']));
  assert.ok(!isFavList('BTCUSD'));
  assert.ok(!isFavList(Array.from({ length: 41 }, () => 'BTCUSD')));
});
