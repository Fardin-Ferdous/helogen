import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSearch, toFilter, groupOf } from '../lib/history-filter.ts';

const NOW = Date.parse('2026-12-13T15:00:00Z');

test('history filters: defaults, periods, custom range, junk ignored', () => {
  const d = readSearch({}, NOW);
  assert.deepEqual(d, { period: '7d', from: null, to: null, kind: null, state: null, account: null });
  const f = toFilter(d, NOW);
  assert.equal(f.from!.toISOString(), '2026-12-07T00:00:00.000Z');
  assert.equal(f.to!.toISOString(), '2026-12-14T00:00:00.000Z');
  const c = toFilter(readSearch({ period: 'custom', from: '2026-11-03', to: '2026-12-01' }, NOW), NOW);
  assert.equal(c.from!.toISOString(), '2026-11-03T00:00:00.000Z');
  assert.equal(c.to!.toISOString(), '2026-12-02T00:00:00.000Z');
  for (const bad of [{ period: 'custom', from: '2026-12-10', to: '2026-12-01' }, { period: 'custom', from: '2026-12-01', to: '2026-12-20' }, { period: '1y' }, { period: 'custom', from: "x' OR 1=1", to: '2026-12-01' }]) {
    assert.equal(readSearch(bad, NOW).period, '7d', JSON.stringify(bad));
  }
  const junk = readSearch({ kind: 'drop table', state: 'paid', account: 'not-a-uuid' }, NOW);
  assert.equal(junk.kind, null); assert.equal(junk.state, null); assert.equal(junk.account, null);
});

test('history filters: types and status groups map to real records only', () => {
  const p = (kind?: string, state?: string) => toFilter(readSearch({ kind, state }, NOW), NOW);
  assert.equal(p('deposit').type, 'deposit');
  assert.deepEqual([p('invite').type, p('invite').statusIn], ['reward', ['referral_reward']]);
  assert.deepEqual([p('perf_fee').type, p('perf_fee').statusIn], ['copy', ['copy_fee']]);
  assert.equal(p('refund').none, true, 'no refund records exist: empty, not something else');
  assert.equal(p('short').none, true);
  assert.deepEqual(p(undefined, 'rejected').statusIn, ['failed', 'rejected', 'cancelled']);
  assert.ok(p(undefined, 'processing').statusNotIn!.includes('confirmed'));
  assert.equal(p('invite', 'rejected').none, true, 'rewards are never rejected');
  assert.deepEqual(p('invite', 'done').statusIn, ['referral_reward']);
  assert.equal(groupOf('requested'), 'processing'); assert.equal(groupOf('completed'), 'done'); assert.equal(groupOf('failed'), 'rejected');
});

test('trader section: staff-panel card ids are the real deposit catalog ids', async () => {
  const { CATALOG } = await import('../lib/deposit-catalog.ts');
  const { TRADER_METHODS } = await import('@helogen/content');
  assert.deepEqual(TRADER_METHODS.map((m) => m.id).sort(), CATALOG.map((c) => c.id).sort());
});
