// Trading maths: exact integers, written rounding rules, hostile input refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseVolume, formatVolume, parsePrice, pointsText, marginMinor, profitMinor, conversionFor, quoteCurrency, leverageFor,
  levelsOk, hit, stoppedOut, marginLevelBp, rateText, contractSize, closePrice, openPrice, typeQuote, commissionMinor, type Spec } from '../src/contract.ts';

const usd = (symbol: string, digits: number, contract: number, conversion: 'direct' | 'divide' = 'direct'): Spec => ({ symbol, digits, contract, conversion, minorDigits: 2, lotDivisor: 1 });

test('volume: 0.01 to 100 lots, two decimals, nothing else', () => {
  assert.equal(parseVolume('0.01'), 1);
  assert.equal(parseVolume('1'), 100);
  assert.equal(parseVolume('1.5'), 150);
  assert.equal(parseVolume('100'), 10_000);
  for (const bad of ['0', '0.00', '0.001', '100.01', '-1', '1e2', '', ' ', 'abc', '1,5', '0x10', '1000', null, 5, {}, ['1']]) assert.equal(parseVolume(bad), null, String(bad));
  assert.equal(formatVolume(1), '0.01');
  assert.equal(formatVolume(150), '1.50');
});

test('prices: no more decimals than the symbol, positive only', () => {
  assert.equal(parsePrice('1.08512', 5), 108_512);
  assert.equal(parsePrice('46468.4', 2), 4_646_840);
  assert.equal(parsePrice('151', 3), 151_000);
  for (const bad of ['1.085123', '-1', '0', '0.00', '1e3', 'NaN', '', '1.2.3', 7, null]) assert.equal(parsePrice(bad, 5), null, String(bad));
  assert.equal(pointsText(108_512, 5), '1.08512');
  assert.equal(pointsText(5, 2), '0.05');
  assert.equal(pointsText(151_000, 0), '151000');
});

test('currencies: quote, conversion, and pairs we refuse', () => {
  assert.equal(quoteCurrency('BTCUSD'), 'USD');
  assert.equal(quoteCurrency('USOIL'), 'USD');
  assert.equal(quoteCurrency('XYZ'), null);
  assert.equal(conversionFor('EURUSD', 'USD'), 'direct');
  assert.equal(conversionFor('USDJPY', 'USD'), 'divide');
  assert.equal(conversionFor('USDJPY', 'JPY'), 'direct');
  assert.equal(conversionFor('EURUSD', 'GBP'), null, 'no cross rates: refused instead of guessed');
  assert.equal(conversionFor('BTCUSD', 'EUR'), null);
  assert.equal(contractSize('EURUSD', 'forex'), 100_000);
  assert.equal(contractSize('XAUUSD', 'metals'), 100);
  assert.equal(contractSize('BTCUSD', 'crypto'), 1);
  assert.equal(leverageFor(2000, 'crypto'), 100, 'crypto capped at 1:100');
  assert.equal(leverageFor(50, 'forex'), 50);
  assert.equal(leverageFor(0, 'forex'), 1);
});

test('margin: exact and rounded up', () => {
  // 1 lot EURUSD at 1.08500, 1:100 → 100,000 × 1.085 / 100 = 1,085.00 USD
  assert.equal(marginMinor(usd('EURUSD', 5, 100_000), 100, 108_500, 100), 108_500n);
  // 0.01 BTC at 46,468.45, 1:100 → 4.6468… → rounded UP to 4.65
  assert.equal(marginMinor(usd('BTCUSD', 2, 1), 1, 4_646_845, 100), 465n);
  // USDJPY on a USD account: 1 lot = 100,000 USD notional, 1:500 → 200.00 USD whatever the price
  assert.equal(marginMinor(usd('USDJPY', 3, 100_000, 'divide'), 100, 151_230, 500), 20_000n);
});

test('profit: buy and sell, truncated toward zero, converted by the close price', () => {
  const eur = usd('EURUSD', 5, 100_000);
  assert.equal(profitMinor(eur, 'buy', 100, 108_500, 108_600), 10_000n, '+10 pips on 1 lot = +100.00');
  assert.equal(profitMinor(eur, 'sell', 100, 108_500, 108_600), -10_000n);
  assert.equal(profitMinor(eur, 'buy', 1, 108_500, 108_501), 1n, '0.01 lot × 1 point = 0.01');
  const btc = usd('BTCUSD', 2, 1);
  assert.equal(profitMinor(btc, 'buy', 1, 4_646_845, 4_646_900), 0n, '0.55 × 0.01 = 0.0055 → 0.00 (toward zero)');
  assert.equal(profitMinor(btc, 'sell', 1, 4_646_845, 4_646_900), 0n, 'losses also truncate toward zero');
  assert.equal(profitMinor(btc, 'buy', 100, 4_646_845, 4_656_845), 10_000n);
  // USDJPY 1 lot, +100 points (0.100 JPY) → 10,000 JPY / 151.330 = 66.0807… USD → 66.08
  const jpy = usd('USDJPY', 3, 100_000, 'divide');
  assert.equal(profitMinor(jpy, 'buy', 100, 151_230, 151_330), 6_608n);
  assert.equal(rateText(jpy, 151_330), '151.330');
  assert.equal(rateText(eur, 108_500), '1');
  // Cent account: one cent lot is 1/100 of a standard lot (1 lot, +1 point = 0.01).
  assert.equal(profitMinor({ ...eur, lotDivisor: 100 }, 'buy', 100, 108_500, 108_501), 1n);
  assert.equal(marginMinor({ ...eur, lotDivisor: 100 }, 100, 108_500, 100), 1_085n);
  // Huge numbers stay exact (bigint), no overflow.
  assert.equal(profitMinor(btc, 'buy', 10_000, 1, 9_000_000_000_000), 899_999_999_999_900n);
});

test('execution side, stop loss and take profit rules', () => {
  const q = { bidPoints: 100, askPoints: 102 };
  assert.equal(openPrice('buy', q), 102);
  assert.equal(openPrice('sell', q), 100);
  assert.equal(closePrice('buy', q), 100);
  assert.equal(closePrice('sell', q), 102);
  assert.equal(levelsOk('buy', 100, 90, 110), 'ok');
  assert.equal(levelsOk('buy', 100, 100, null), 'sl', 'stop loss at the price is refused');
  assert.equal(levelsOk('buy', 100, null, 99), 'tp');
  assert.equal(levelsOk('sell', 102, 101, null), 'sl');
  assert.equal(levelsOk('sell', 102, 110, 90), 'ok');
  assert.equal(hit('buy', 89, 90, 110), 'stop_loss');
  assert.equal(hit('buy', 110, 90, 110), 'take_profit');
  assert.equal(hit('buy', 100, 90, 110), null);
  assert.equal(hit('sell', 111, 110, 90), 'stop_loss');
  assert.equal(hit('sell', 90, 110, 90), 'take_profit');
  assert.equal(hit('sell', 100, null, null), null);
});

test('margin level and stop-out', () => {
  assert.equal(marginLevelBp(100n, 0n), null);
  assert.equal(marginLevelBp(200n, 100n), 20_000);
  assert.equal(stoppedOut(0n, 100n, 0), true, 'equity gone: always stop out');
  assert.equal(stoppedOut(-5n, 100n, 0), true);
  assert.equal(stoppedOut(10n, 100n, 0), false, 'type with 0 %: only when equity is gone');
  assert.equal(stoppedOut(20n, 100n, 20), true, 'at the level');
  assert.equal(stoppedOut(21n, 100n, 20), false);
  assert.equal(stoppedOut(-5n, 0n, 20), false, 'no trades, nothing to stop out');
});

test('account type spread and commission', () => {
  const q = { bidPoints: 108_500, askPoints: 108_510, stale: false };
  assert.deepEqual(typeQuote(q, 100), q, '100 % = unchanged');
  assert.deepEqual([typeQuote(q, 0).bidPoints, typeQuote(q, 0).askPoints], [108_505, 108_505], '0 % = mid');
  assert.deepEqual([typeQuote(q, 50).bidPoints, typeQuote(q, 50).askPoints], [108_502, 108_508], 'rounded outwards');
  assert.deepEqual([typeQuote(q, 200).bidPoints, typeQuote(q, 200).askPoints], [108_495, 108_515]);
  const odd = typeQuote({ bidPoints: 100, askPoints: 103 }, 0);
  assert.ok(odd.bidPoints <= odd.askPoints && odd.askPoints - odd.bidPoints <= 1, 'odd spread: never crossed');
  const crossed = typeQuote({ bidPoints: 105, askPoints: 100 }, 0);
  assert.ok(crossed.bidPoints <= crossed.askPoints, 'a crossed feed never gives ask below bid');
  assert.ok(typeQuote({ bidPoints: 1, askPoints: 1 }, 0).bidPoints >= 1, 'never zero or negative');
  assert.equal(commissionMinor(350, 100), 350n, '1 lot');
  assert.equal(commissionMinor(350, 1), 4n, '0.01 lot rounds up');
  assert.equal(commissionMinor(5, 1), 1n);
  assert.equal(commissionMinor(0, 10_000), 0n);
  assert.equal(commissionMinor(-5, 100), 0n, 'negative rate never pays the customer');
  assert.equal(commissionMinor(350, 100, 100), 4n, 'cent lot pays on its standard-lot size');
});
