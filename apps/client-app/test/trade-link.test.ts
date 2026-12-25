import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tradeLink, MT5_OPEN } from '../lib/trade-link.ts';

test('a market click opens the Helogen Terminal on that market, or MetaTrader 5 for the desktop choice', () => {
  assert.deepEqual(tradeLink('EURUSD', 'web'), { href: '/terminal?symbol=EURUSD', external: false });
  assert.deepEqual(tradeLink('XAUUSD', 'ask'), { href: '/terminal?symbol=XAUUSD', external: false });
  assert.deepEqual(tradeLink('BTCUSD', 'desktop'), { href: MT5_OPEN, external: true });
});

test('abuse: odd symbols never reach the address', () => {
  for (const bad of ['', 'eurusd', 'EUR/USD', 'EURUSD&x=1', '../admin', 'A'.repeat(20), 'EURUSD\n', 'javascript:alert(1)']) assert.equal(tradeLink(bad, 'web'), null, bad);
});
