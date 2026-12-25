import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkTrader, applyMethods, TRADER_FEATURES, TRADER_LOCKED, TRADER_METHODS } from '../src/trader.ts';

test('trader settings: only listed features, booleans only; money-critical keys can never be set', () => {
  assert.deepEqual(checkTrader({}), { ok: true, config: { features: {}, methods: {} } });
  const ok = checkTrader({ features: { 'markets.trade_list': false, 'wallet.metamask': true } });
  assert.ok(ok.ok && ok.config.features['markets.trade_list'] === false);
  for (const k of TRADER_LOCKED) {
    assert.equal(checkTrader({ features: { [k]: true } }).ok, false, `${k} must stay developer-controlled`);
    assert.ok(!TRADER_FEATURES.some((f) => f.key === k));
  }
  assert.equal(checkTrader({ features: { 'markets.page': 'yes' } }).ok, false);
  assert.equal(checkTrader({ features: { __proto__: true } as never }).ok, true, 'prototype keys are not own keys');
  assert.equal(checkTrader('x').ok, false);
});

test('trader settings: card texts are plain and short, limits are sane, unknown methods refused', () => {
  const good = checkTrader({ methods: { bkash: { name: 'bKash Personal', time: 'Instant', fee: '1%', min: 5, max: 500, order: 1, hidden: false } } });
  assert.ok(good.ok); assert.deepEqual(good.ok && good.config.methods.bkash, { name: 'bKash Personal', time: 'Instant', fee: '1%', min: 5, max: 500, order: 1 });
  assert.equal(checkTrader({ methods: { bkash: { name: '<script>x</script>' } } }).ok, false, 'no markup');
  assert.equal(checkTrader({ methods: { bkash: { min: 500, max: 5 } } }).ok, false, 'min above max');
  assert.equal(checkTrader({ methods: { bkash: { min: -1 } } }).ok, false);
  assert.equal(checkTrader({ methods: { bkash: { max: 1.5 } } }).ok, false);
  assert.equal(checkTrader({ methods: { paypal: { name: 'PayPal' } } }).ok, false, 'no new methods from here');
  assert.equal(checkTrader({ methods: { bkash: { name: 'x'.repeat(41) } } }).ok, false);
});

test('trader settings: applied to a catalog (hide, rename, reorder) without inventing methods', () => {
  const cat = TRADER_METHODS.slice(0, 3).map((m) => ({ id: m.id, name: m.name, time: 't', feePct: '0%', minUsd: 10, maxUsd: 100 }));
  const out = applyMethods(cat, { features: {}, methods: { [cat[0]!.id]: { hidden: true }, [cat[2]!.id]: { order: 0, name: 'First', max: 50 } } });
  assert.deepEqual(out.map((x) => x.id), [cat[2]!.id, cat[1]!.id]);
  assert.equal(out[0]!.name, 'First'); assert.equal(out[0]!.maxUsd, 50);
  assert.deepEqual(applyMethods(cat, null).map((x) => x.id), cat.map((x) => x.id));
});
