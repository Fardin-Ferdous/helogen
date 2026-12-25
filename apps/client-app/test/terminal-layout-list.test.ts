// Chart layout saving (owner's brief 2026-12-14): names, copies, the Layouts list order and search, the row line.
// Abuse: names the server would refuse, hostile search text, odd sort values.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanLayoutName, copyName, listLayouts, layoutLine, pairText, isLayoutSort } from '../lib/terminal/layout-list.ts';
import type { SavedLayout } from '../lib/terminal/workspace.ts';

const lay = (name: string, at: number, symbol = 'XAUUSD', tf = 1): SavedLayout => ({
  id: '00000000-0000-4000-8000-000000000000', name, at,
  data: { grid: '1', sync: { symbol: false, tf: false, crosshair: true, time: false, drawings: false }, charts: [{ symbol, tf, type: 'candles', studies: [], drawings: [] }] },
} as unknown as SavedLayout);

test('layout names: cleaned, refused when the server would refuse them', () => {
  assert.equal(cleanLayoutName('  Xau   gold  '), 'Xau gold');
  assert.equal(cleanLayoutName(''), null);
  assert.equal(cleanLayoutName('   '), null);
  assert.equal(cleanLayoutName('x'.repeat(41)), null);
  assert.equal(cleanLayoutName('<script>'), null);
  assert.equal(cleanLayoutName('a"b'), null);
  assert.equal(cleanLayoutName(42), null);
  assert.equal(cleanLayoutName('EUR/USD 1h (main)'), 'EUR/USD 1h (main)');
});

test('make a copy: "<name> copy", then numbered, always 40 characters or less', () => {
  assert.equal(copyName('Xau', ['Xau']), 'Xau copy');
  assert.equal(copyName('Xau', ['Xau', 'Xau copy']), 'Xau copy 2');
  assert.equal(copyName('Xau', ['Xau', 'XAU COPY', 'xau copy 2']), 'Xau copy 3');
  const long = 'L'.repeat(40);
  const c = copyName(long, [long]);
  assert.ok(c.length <= 40 && c.endsWith(' copy'));
  assert.ok(cleanLayoutName(c));
});

test('layouts list: search every word, 4 orders', () => {
  const list = [lay('Xau', 2_000), lay('Xau copy', 3_000), lay('btc scalp', 1_000), lay('Alpha', 4_000)];
  assert.deepEqual(listLayouts(list, '', 'nameAsc').map((x) => x.name), ['Alpha', 'btc scalp', 'Xau', 'Xau copy']);
  assert.deepEqual(listLayouts(list, '', 'nameDesc').map((x) => x.name), ['Xau copy', 'Xau', 'btc scalp', 'Alpha']);
  assert.deepEqual(listLayouts(list, '', 'dateAsc').map((x) => x.name), ['btc scalp', 'Xau', 'Xau copy', 'Alpha']);
  assert.deepEqual(listLayouts(list, '', 'dateDesc').map((x) => x.name), ['Alpha', 'Xau copy', 'Xau', 'btc scalp']);
  assert.deepEqual(listLayouts(list, 'XAU', 'nameAsc').map((x) => x.name), ['Xau', 'Xau copy']);
  assert.deepEqual(listLayouts(list, 'xau  copy', 'nameAsc').map((x) => x.name), ['Xau copy']);
  assert.deepEqual(listLayouts(list, '.*', 'nameAsc'), []); // text, not a pattern
  assert.deepEqual(listLayouts(list, 'zzz', 'nameAsc'), []);
  assert.equal(listLayouts(list, 'a'.repeat(5000), 'nameAsc').length, 0);
  assert.ok(isLayoutSort('dateDesc'));
  assert.equal(isLayoutSort('constructor'), false);
  assert.equal(isLayoutSort(null), false);
});

test('layouts list: row line like the reference', () => {
  const at = Date.UTC(2026, 11, 14, 17, 2);
  assert.equal(layoutLine(lay('Xau', at), (tf) => `${tf}m`, 'Asia/Dhaka'), 'XAU/USD, 1m (Dec 14, 2026, 23:02)');
  assert.equal(pairText('ETHUSD'), 'ETH/USD');
  assert.equal(pairText('US500'), 'US500');
});
