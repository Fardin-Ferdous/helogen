// One-click trading preferences: the stored form and volume, normal and hostile values (abuse).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isForm, isVolumeText } from '../lib/terminal/order-prefs.ts';

test('form: only the three forms are accepted', () => {
  for (const f of ['regular', 'oneClick', 'risk']) assert.equal(isForm(f), true);
  for (const bad of ['oneclick', 'ONECLICK', '', null, undefined, 1, {}, ['oneClick'], '__proto__']) assert.equal(isForm(bad), false, String(bad));
});

test('volume: 0.01 to 100 lots with at most 2 decimals', () => {
  for (const v of ['0.01', '0.1', '1', '1.5', '10.25', '100']) assert.equal(isVolumeText(v), true, v);
});

test('volume: zero, negative, too big, too precise and odd text are refused (abuse)', () => {
  for (const v of ['0', '0.00', '0.001', '-1', '100.01', '101', '1000', '1e2', ' 1', '1 ', '1,5', '.5', '5.', 'NaN', 'Infinity', '0x10', '', '١']) {
    assert.equal(isVolumeText(v), false, v);
  }
  for (const v of [1, null, undefined, {}, ['1']]) assert.equal(isVolumeText(v), false, String(v));
});
