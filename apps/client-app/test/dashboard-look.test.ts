import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TRADER_FEATURES, TRADER_LOCKED, checkTrader, SHIPPED_PRESETS, checkDesign, applyNav } from '@helogen/content';
import { CLIENT_NAV } from '@helogen/ui';
import { setTraderFeatures } from '../lib/trader-overrides.ts';
import { lookFlags, homePath } from '../lib/look.ts';

const KEYS = ['dashboard.slate_look', 'dashboard.home', 'dashboard.portfolio', 'dashboard.last_tx', 'dashboard.account_cards'];

test('dashboard look: every new switch is a registered flag, on by default and settable from the staff panel', () => {
  setTraderFeatures({});
  const settable = new Set(TRADER_FEATURES.map((f) => f.key));
  for (const k of KEYS) {
    assert.ok(settable.has(k), `${k} in the Trader section`);
    assert.equal(lookFlags().isOn(k), true, `${k} on by default`);
  }
  assert.equal(homePath(), '/dashboard');
});

test('dashboard look: staff can switch the dashboard off; sign-in then lands on My accounts', () => {
  setTraderFeatures({ 'dashboard.home': false, 'dashboard.slate_look': false });
  try {
    assert.equal(lookFlags().isOn('dashboard.home'), false);
    assert.equal(lookFlags().isOn('dashboard.slate_look'), false);
    assert.equal(homePath(), '/accounts');
  } finally { setTraderFeatures({}); }
});

test('dashboard look abuse: the Trader section refuses non-boolean values and locked keys', () => {
  const bad = checkTrader({ features: { 'dashboard.home': 'yes', 'trading.real': true, 'dashboard.slate_look': 1 } });
  assert.equal(bad.ok, false);
  if (!bad.ok) {
    assert.ok(bad.errors['f:dashboard.home']);
    assert.ok(bad.errors['f:dashboard.slate_look']);
    assert.ok(bad.errors['f:trading.real']);
  }
  for (const k of TRADER_LOCKED) assert.ok(!KEYS.includes(k));
});

test('dashboard look: Slate Green preset is valid Design Studio input', () => {
  const p = SHIPPED_PRESETS.find((x) => x.id === 'shipped:slate-green');
  assert.ok(p);
  assert.ok(checkDesign(p.config).ok);
});

test('dashboard menu: Dashboard is the first entry, a single link, and staff can hide or move it', () => {
  const first = CLIENT_NAV[0]!;
  assert.equal(first.id, 'dashboard');
  assert.equal(first.href, '/dashboard');
  const hidden = applyNav(CLIENT_NAV, { groups: { dashboard: { hidden: true } }, items: {} } as never);
  assert.ok(!hidden.some((g) => g.id === 'dashboard'));
  assert.ok(hidden.some((g) => g.items.some((i) => i.id === 'accounts')), 'My accounts stays');
});

test('every staff switch reaches the trader site: each Trader section key is a flag this site reads', async () => {
  const { readFileSync } = await import('node:fs');
  const look = new Set(lookFlags().list().map((d) => d.key));
  const controls = new Set([...readFileSync(new URL('../lib/controls.ts', import.meta.url), 'utf8').matchAll(/flags\.register\(\{ key: '([a-z0-9_.]+)'/g)].map((m) => m[1]));
  assert.ok(controls.has('deposits.manual') && controls.has('trading.real'), 'the controls list was read');
  for (const f of TRADER_FEATURES) assert.ok(look.has(f.key) || controls.has(f.key), `${f.key} is in the Trader section but the trader site never reads it`);
  for (const k of TRADER_LOCKED) assert.ok(!TRADER_FEATURES.some((f) => f.key === k), `${k} stays developer-controlled`);
});

test('site switches from the staff panel win over the code default (home page, sign-in card)', () => {
  setTraderFeatures({ 'site.home_page': true, 'auth.split_card': false });
  try {
    assert.equal(lookFlags().isOn('site.home_page'), true);
    assert.equal(lookFlags().isOn('auth.split_card'), false);
  } finally { setTraderFeatures({}); }
  assert.equal(lookFlags().isOn('site.home_page'), false, 'shipped default: home page off (owner, 2026-12-15)');
});
