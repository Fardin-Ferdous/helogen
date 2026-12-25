import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CATALOG, liveFor } from '../lib/deposit-catalog.ts';

const m = (id: string, name: string, asset?: string, network?: string) => ({ id, name, asset, network, min: '10.00', max: '100.00', time: 'x' });
const byId = (id: string) => CATALOG.find((e) => e.id === id)!;

test('deposit catalog: the owner\'s 14 methods, fee 0%, limits as given', () => {
  assert.equal(CATALOG.length, 14);
  assert.ok(CATALOG.every((e) => e.feePct === '0%' && e.minUsd > 0 && e.maxUsd > e.minUsd));
  assert.deepEqual([byId('bkash').minUsd, byId('bkash').maxUsd, byId('nagad').maxUsd, byId('neteller').minUsd], [50, 300, 200, 50]);
  assert.equal(new Set(CATALOG.map((e) => e.id)).size, CATALOG.length);
});

test('deposit catalog: a card is usable only when a real method matches it', () => {
  const live = [m('mm_usdt_bsc', 'USDT on BNB Smart Chain via MetaMask', 'USDT', 'BNB'), m('mm_usdc_eth', 'USDC on Ethereum via MetaMask', 'USDC', 'Ethereum'), m('bkash_1', 'bKash Personal')];
  assert.equal(liveFor(byId('usdt_bep20'), live)?.id, 'mm_usdt_bsc');
  assert.equal(liveFor(byId('usdc_erc20'), live)?.id, 'mm_usdc_eth');
  assert.equal(liveFor(byId('bkash'), live)?.id, 'bkash_1');
  for (const id of ['usdt_erc20', 'usdt_trc20', 'usdc_bep20', 'btc', 'nagad', 'skrill', 'neteller', 'binancepay']) assert.equal(liveFor(byId(id), live), null, id);
});

test('deposit catalog abuse: a coin on the wrong network, or a crypto method named like a wallet, never matches', () => {
  assert.equal(liveFor(byId('usdt_trc20'), [m('a', 'USDT', 'USDT', 'Polygon')]), null);
  assert.equal(liveFor(byId('bkash'), [m('b', 'bKash coin', 'USDT', 'BNB')]), null);
  assert.equal(liveFor(byId('nagad'), []), null);
});
