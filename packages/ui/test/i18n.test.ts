import { test } from 'node:test';
import assert from 'node:assert/strict';
import { t, en, bn, formatMoney, minorToDecimalString, currencyDigits, formatNumber, dirFor, isLocale } from '../src/i18n/index.ts';

test('every English key exists in Bangla and no extras', () => {
  assert.deepEqual(Object.keys(bn).sort(), Object.keys(en).sort());
  for (const [k, v] of Object.entries(bn)) assert.ok(v.trim().length > 0, `empty bn: ${k}`);
});

test('placeholders match across languages', () => {
  const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const k of Object.keys(en) as (keyof typeof en)[]) assert.deepEqual(ph(bn[k]), ph(en[k]), k);
});

test('English copy follows the Words guide (short)', () => {
  for (const [k, v] of Object.entries(en)) {
    const words = v.split(/\s+/).length;
    assert.ok(words <= 15, `${k} has ${words} words`);
    assert.ok(!v.includes('!'), `${k} uses an exclamation mark`);
  }
});

test('t fills placeholders and leaves unknown ones', () => {
  assert.equal(t('en', 'top.notifications', { count: 3 }), 'Notifications, 3 unread');
  assert.equal(t('bn', 'top.notifications', { count: 3 }), 'নোটিফিকেশন, 3টি না-পড়া');
  assert.equal(t('en', 'top.language'), 'Language: {lang}');
});

test('t does not allow prototype tricks in placeholders', () => {
  assert.equal(t('en', 'top.language', { toString: 'x' } as unknown as Record<string, string>), 'Language: {lang}');
});

test('locale guard and direction', () => {
  assert.equal(isLocale('bn'), true);
  assert.equal(isLocale('__proto__'), false);
  assert.equal(isLocale('constructor'), false);
  assert.equal(dirFor('en'), 'ltr');
});

test('minor units to exact decimal strings', () => {
  assert.equal(minorToDecimalString(123456n, 'USD'), '1234.56');
  assert.equal(minorToDecimalString(5, 'USD'), '0.05');
  assert.equal(minorToDecimalString(-5n, 'USD'), '-0.05');
  assert.equal(minorToDecimalString(1500, 'JPY'), '1500');
  assert.equal(minorToDecimalString(123456n, 'KWD'), '123.456');
  // beyond float precision, still exact
  assert.equal(minorToDecimalString(9007199254740993n, 'USD'), '90071992547409.93');
  assert.throws(() => minorToDecimalString(1.5, 'USD'));
  assert.throws(() => minorToDecimalString(1, 'usd1'));
});

test('currency digits', () => {
  assert.equal(currencyDigits('USD'), 2);
  assert.equal(currencyDigits('jpy'), 0);
  assert.equal(currencyDigits('BDT'), 2);
});

test('formatMoney', () => {
  assert.equal(formatMoney(1248620n, 'USD'), '$12,486.20');
  assert.equal(formatMoney(8420, 'USD', { sign: 'always' }), '+$84.20');
  assert.equal(formatMoney(-420, 'USD', { sign: 'always' }), '−$4.20');
  assert.equal(formatMoney(0, 'USD', { sign: 'always' }), '$0.00');
  assert.equal(formatMoney(9007199254740993n, 'USD'), '$90,071,992,547,409.93');
  // Bangla with Latin digits for figures, native digits when asked
  assert.match(formatMoney(150000, 'BDT', { locale: 'bn' }), /1,500\.00/);
  assert.match(formatMoney(150000, 'BDT', { locale: 'bn', digits: 'native' }), /[০-৯]/);
});

test('formatNumber', () => {
  assert.equal(formatNumber(1.08502, { fraction: 5 }), '1.08502');
  assert.equal(formatNumber(-3.5, { fraction: 1 }), '−3.5');
});
