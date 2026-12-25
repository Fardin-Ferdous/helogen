import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTraderFeatures, traderOverride } from '../lib/trader-overrides.ts';

test('trader overrides: staff settings win for listed keys only; real trading can never be switched here', () => {
  setTraderFeatures({ 'markets.trade_list': false, 'trading.real': true, 'transfer.to_other_clients': true, 'site.dynamic_config': false });
  assert.equal(traderOverride('markets.trade_list'), false);
  assert.equal(traderOverride('trading.real'), undefined);
  assert.equal(traderOverride('transfer.to_other_clients'), undefined);
  assert.equal(traderOverride('site.dynamic_config'), undefined);
  assert.equal(traderOverride('profile.photo'), undefined, 'not published: code default');
  setTraderFeatures({});
  assert.equal(traderOverride('markets.trade_list'), undefined);
});

test('settings security: login email is masked; odd input never leaks the whole address', async () => {
  const { maskEmail } = await import('../lib/mask-email.ts');
  assert.equal(maskEmail('fardin123@gmail.com'), 'f****3@gmail.com');
  assert.equal(maskEmail('a@x.com'), 'a****@x.com');
  assert.equal(maskEmail('no-at-sign'), '****');
  assert.equal(maskEmail('@x.com'), '****');
});
