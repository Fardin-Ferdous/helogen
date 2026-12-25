// Most traded markets: totals only, newest window, odd inputs clamped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mostTraded } from '../src/popular.ts';

test('mostTraded: asks for totals per market with clamped days and limit, drops junk rows', async () => {
  const seen: unknown[][] = [];
  const q = async (sql: string, params: unknown[]) => {
    seen.push(params);
    assert.match(sql, /GROUP BY symbol/);
    assert.doesNotMatch(sql, /trading_account_id|user_id/);
    return [
      { symbol: 'XAUUSD', v: '309227' }, { symbol: 'EURUSD', v: 1000 },
      { symbol: "x'; DROP", v: 5 }, { symbol: 'BTCUSD', v: 0 }, { symbol: 'ETHUSD', v: 'NaN' },
    ];
  };
  assert.deepEqual(await mostTraded(q, 30, 20), [{ symbol: 'XAUUSD', centilots: 309227 }, { symbol: 'EURUSD', centilots: 1000 }]);
  await mostTraded(q, 9999, 9999);
  await mostTraded(q, -4, Number.NaN);
  assert.deepEqual(seen, [[30, 20], [90, 50], [1, 20]]);
});

test('sentiment: percentages only, needs enough traders, hostile symbol never reaches the database', async () => {
  const { sentiment } = await import('../src/popular.ts');
  let calls = 0;
  const mk = (row: Record<string, unknown>) => async (sql: string, params: unknown[]) => {
    calls++;
    assert.match(sql, /status = 'open'/);
    assert.deepEqual(params, ['BTCUSD']);
    return [row];
  };
  assert.deepEqual(await sentiment(mk({ b: '560', s: '440', n: 12 }), 'BTCUSD'), { symbol: 'BTCUSD', buyPercent: 56, sellPercent: 44, traders: 12 });
  assert.equal(await sentiment(mk({ b: 5, s: 5, n: 4 }), 'BTCUSD'), null, 'too few traders: no bar');
  assert.equal(await sentiment(mk({ b: 0, s: 0, n: 9 }), 'BTCUSD'), null);
  const before = calls;
  for (const bad of ["BTC'; DROP", '', 'a'.repeat(40), 'btc usd']) assert.equal(await sentiment(mk({}), bad), null);
  assert.equal(calls, before, 'bad symbols are refused before any query');
});
