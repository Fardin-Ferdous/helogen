/**
 * Dynamic platform: Design Studio values and the CSS they become, menus, settings, announcements, and the
 * published-configuration store on a real PostgreSQL database (publish, conflicts, restore, history kept for good).
 * Abuse cases: CSS injection, unknown settings, outside links, hidden-entry tricks, direct SQL edits of history.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { testDb, type TestDb } from '../../money/test/db.ts';
import { DESIGN_FIELDS, checkDesign, designOutput, SHIPPED_PRESETS } from '../src/design.ts';
import { checkNav, applyNav, checkSettings, homeSections, checkBanners, activeBanners, cleanPath, type NavCatalog } from '../src/menus.ts';
import { SiteConfigService, CONFIG_MESSAGES } from '../src/site-config.ts';

/* ------------------------------- Design ------------------------------- */
test('design: nothing saved = no CSS at all, so the site looks exactly as shipped', () => {
  assert.deepEqual(designOutput({ values: {} }), { css: '', attrs: { motion: 'full', hover: 'on' } });
  assert.deepEqual(designOutput(null).css, '');
});

test('design: every shipped colour shown in the editor is the one in the generated tokens.css', () => {
  const css = readFileSync(new URL('../../../apps/client-app/app/tokens.css', import.meta.url), 'utf8');
  const root = css.slice(0, css.indexOf('}'));
  for (const f of DESIGN_FIELDS.filter((x) => x.type === 'color' && x.shipped)) {
    const m = new RegExp(`--${f.cssVar}: ([^;]+);`).exec(root);
    assert.ok(m, `tokens.css has --${f.cssVar}`);
    assert.equal(m[1]!.toLowerCase(), f.shipped!.toLowerCase(), f.id);
  }
});

test('design: good values become custom properties; values equal to the shipped ones are not stored', () => {
  const c = checkDesign({ values: { brand: '#12AB34', 'nav-width': '260', 'radius-lg': '20px', 'font-heading': 'serif', motion: 'reduced', hover: 'off', speed: 'fast', 'ink': '#FFFFFF', 'glass': 'rgba(1, 2, 3, .5)' } });
  assert.ok(c.ok);
  assert.deepEqual(c.config.values, { brand: '#12ab34', 'font-heading': 'serif', glass: 'rgba(1,2,3,0.5)', hover: 'off', motion: 'reduced', 'nav-width': '260px', 'radius-lg': '20px', speed: 'fast' });
  const out = designOutput(c.config);
  assert.deepEqual(out.attrs, { motion: 'reduced', hover: 'off' });
  assert.match(out.css, /^:root\[data-brand\], :root\[data-brand\] \[data-theme\]\{[^{}]*\}$/);
  for (const part of ['--brand:#12ab34', '--layout-nav-w:260px', '--radius-lg:20px', '--font-display:var(--font-serif-face)', '--t-fast:100ms', '--glass:rgba(1,2,3,0.5)']) assert.ok(out.css.includes(part), part);
});

test('attack: CSS injection, outside files and unknown settings are refused, never stored', () => {
  const bad: Record<string, string>[] = [
    { brand: 'red;}body{display:none' }, { brand: 'url(https://evil.example/x.png)' }, { brand: 'expression(alert(1))' },
    { brand: '</style><script>alert(1)</script>' }, { brand: '#12345' }, { brand: 'rgba(300,0,0,1)' }, { brand: 'var(--x)' },
    { 'nav-width': '5000' }, { 'nav-width': '-1' }, { 'nav-width': '250px;color:red' }, { 'heading-weight': '750' },
    { 'font-body': 'Comic Sans' }, { 'font-body': 'geist;}' }, { motion: 'crazy' }, { 'page-title-tracking': '1em' },
    { 'position': 'fixed' }, { '--brand': '#000000' }, JSON.parse('{"__proto__":"#000000"}'),
  ];
  for (const values of bad) assert.equal(checkDesign({ values }).ok, false, JSON.stringify(values));
  assert.equal(checkDesign({ values: Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`x${i}`, '1'])) }).ok, false, 'too many');
  assert.equal(checkDesign('body{}').ok, false);
  assert.equal(checkDesign({ values: [] }).ok, false);
  // A bad value that somehow got into the database is dropped when the CSS is made, never printed.
  const out = designOutput({ values: { brand: 'red;}*{display:none', ink: '#ffffff', unknown: '#000' } });
  assert.equal(out.css, ':root[data-brand], :root[data-brand] [data-theme]{--ink:#ffffff}');
});

test('design: shipped presets are valid, and the first is the shipped look', () => {
  for (const p of SHIPPED_PRESETS) assert.ok(checkDesign(p.config).ok, p.name);
  assert.deepEqual(SHIPPED_PRESETS[0]!.config.values, {});
});

/* -------------------------------- Menus -------------------------------- */
const clientCat: NavCatalog = { groups: ['trading', 'payments'], items: ['accounts', 'markets', 'deposit', 'withdraw'], locked: ['accounts'] };
const staffCat: NavCatalog = { groups: ['Money', 'System'], items: ['/deposits', '/staff', '/'], locked: ['/'], roles: ['support', 'compliance', 'finance', 'admin'], labels: true };
const groups = [
  { id: 'trading', items: [{ id: 'accounts', label: 'Accounts' }, { id: 'markets', label: 'Markets' }] },
  { id: 'payments', items: [{ id: 'deposit', label: 'Deposit' }, { id: 'withdraw', label: 'Withdraw' }] },
];

test('menus: hide, reorder and (staff panel) rename existing entries only', () => {
  const c = checkNav({ groups: { payments: { order: 0 } }, items: { withdraw: { order: 0 }, markets: { hidden: true } } }, clientCat);
  assert.ok(c.ok);
  const out = applyNav(groups, c.config);
  assert.deepEqual(out.map((g) => g.id), ['payments', 'trading']);
  assert.deepEqual(out[0]!.items.map((i) => i.id), ['withdraw', 'deposit']);
  assert.deepEqual(out[1]!.items.map((i) => i.id), ['accounts']);
  const s = checkNav({ groups: {}, items: { '/staff': { label: 'Team', hideFor: ['finance'] } } }, staffCat);
  assert.ok(s.ok);
  const staffGroups = [{ id: 'System', items: [{ id: '/staff', label: 'Staff' }] }];
  assert.equal(applyNav(staffGroups, s.config, { roles: ['admin'], labels: true })[0]!.items[0]!.label, 'Team');
  assert.equal(applyNav(staffGroups, s.config, { roles: ['finance'], labels: true }).length, 0, 'hidden from finance');
  assert.equal(applyNav(staffGroups, s.config, { roles: ['finance', 'admin'], labels: true }).length, 1, 'shown when another role keeps it');
});

test('attack: menus cannot add entries, change addresses, hide the home page or use markup', () => {
  assert.equal(checkNav({ groups: {}, items: { evil: { order: 1 } } }, clientCat).ok, false, 'unknown entry');
  assert.equal(checkNav({ groups: { admin: {} }, items: {} }, clientCat).ok, false, 'unknown group');
  assert.equal(checkNav({ groups: {}, items: { accounts: { hidden: true } } }, clientCat).ok, false, 'locked');
  assert.equal(checkNav({ groups: {}, items: { markets: { label: 'X' } } }, clientCat).ok, false, 'customer labels live in Website content');
  assert.equal(checkNav({ groups: {}, items: { '/staff': { label: '<img src=x onerror=alert(1)>' } } }, staffCat).ok, false);
  assert.equal(checkNav({ groups: {}, items: { '/staff': { hideFor: ['root'] } } }, staffCat).ok, false);
  assert.equal(checkNav({ groups: {}, items: { '/staff': { order: 1e9 } } }, staffCat).ok, false);
  assert.equal(checkNav({ groups: {}, items: { '/deposits': { href: 'https://evil.example' } } }, staffCat).ok, true, 'extra fields are ignored...');
  const c = checkNav({ groups: {}, items: { '/deposits': { href: 'https://evil.example' } } }, staffCat);
  assert.ok(c.ok && !('href' in (c.config.items['/deposits'] ?? {})), '...and never stored');
  // applyNav only ever removes: entries a person may not open are never added back.
  const filtered = [{ id: 'System', items: [{ id: '/staff', label: 'Staff' }] }];
  assert.deepEqual(applyNav(filtered, { groups: {}, items: { '/deposits': { order: 0 } } }).flatMap((g) => g.items.map((i) => i.id)), ['/staff']);
});

/* ------------------------- Settings and announcements ------------------------- */
test('settings: contact details and home sections are checked; sections keep the shipped order unless set', () => {
  const ok = checkSettings({ contact: { email: 'Help@Helogen.example', phone: '+880 1712 345678', address: 'Dhaka', hours: 'Sun-Thu 9-6' }, home: { order: ['safety'], hidden: ['app'] } });
  assert.ok(ok.ok);
  assert.equal(ok.config.contact.email, 'help@helogen.example');
  assert.deepEqual(homeSections(ok.config), ['safety', 'features', 'how', 'end']);
  assert.deepEqual(homeSections(null), ['features', 'how', 'app', 'safety', 'end']);
  for (const raw of [{ contact: { email: 'not-an-email' } }, { contact: { phone: 'call me' } }, { contact: { address: '<script>' } }, { home: { hidden: ['hero'] } }, { home: { order: ['how', 'how'] } }])
    assert.equal(checkSettings(raw).ok, false, JSON.stringify(raw));
});

test('announcements: plain text, own-site links, a time window; at most five', () => {
  const now = Date.parse('2026-12-13T10:00:00Z');
  const c = checkBanners({ items: [
    { id: 'aaaa1', on: true, audience: 'client', tone: 'info', text: { en: 'Markets close early on Friday.', bn: 'শুক্রবার মার্কেট আগে বন্ধ হবে।' }, href: '/support', startsAt: '2026-12-13T00:00:00Z', endsAt: '2026-12-14T00:00:00Z' },
    { id: 'aaaa2', on: false, audience: 'client', tone: 'info', text: { en: 'Off' } },
    { id: 'aaaa3', on: true, audience: 'staff', tone: 'pending', text: { en: 'System update tonight.' } },
    { id: 'aaaa4', on: true, audience: 'client', tone: 'success', text: { en: 'Later' }, startsAt: '2026-12-20T00:00:00Z' },
  ] });
  assert.ok(c.ok);
  assert.deepEqual(activeBanners(c.config, 'client', now).map((b) => b.id), ['aaaa1']);
  assert.deepEqual(activeBanners(c.config, 'staff', now).map((b) => b.id), ['aaaa3']);
  const one = (b: Record<string, unknown>) => checkBanners({ items: [{ id: 'bbbb1', on: true, audience: 'client', tone: 'info', text: { en: 'Hi' }, ...b }] }).ok;
  assert.equal(one({ href: 'https://evil.example/login' }), false, 'outside link');
  assert.equal(one({ href: '//evil.example' }), false, 'protocol-relative link');
  assert.equal(one({ href: '/a/../../x' }), false);
  assert.equal(one({ text: { en: '<b>hi</b>' } }), false);
  assert.equal(one({ text: { en: 'hi‮' } }), false, 'direction trick');
  assert.equal(one({ audience: 'everyone' }), false);
  assert.equal(one({ startsAt: '2026-12-14T00:00:00Z', endsAt: '2026-12-13T00:00:00Z' }), false);
  assert.equal(checkBanners({ items: Array.from({ length: 6 }, (_, i) => ({ id: `cccc${i}`, on: true, audience: 'client', tone: 'info', text: { en: 'x' } })) }).ok, false);
  assert.equal(cleanPath('/support/help/verify-identity'), '/support/help/verify-identity');
  assert.equal(cleanPath('javascript:alert(1)'), null);
});

/* ------------------------------ Database store ------------------------------ */
const db: TestDb | null = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
let clock = Date.now();
const svc = () => new SiteConfigService({ query: db!.query, now: () => clock, navCatalog: (s) => (s === 'client' ? clientCat : staffCat) });
const staff = async () => String((await db!.raw(`INSERT INTO staff_users (email, name, roles, status) VALUES ($1, 'Designer', ARRAY['admin'], 'active') RETURNING id`, [`d.${randomBytes(5).toString('hex')}@helogen.local`]))[0]!.id);

test('store: publish shows on the site; a draft does not; history keeps who and when', { skip: skip() }, async () => {
  const s = svc(); const who = await staff();
  assert.deepEqual(await s.get('design', 'client'), { values: {} }, 'shipped look before anything is published');
  assert.deepEqual(await s.saveDraft(who, 'design', 'client', { values: { brand: '#112233' } }), { ok: true, value: null });
  s.refresh();
  assert.deepEqual(await s.get('design', 'client'), { values: {} }, 'a draft is never live');
  const st = await s.editorState('design', 'client');
  assert.deepEqual(st.draft, { values: { brand: '#112233' } });
  const p = await s.publish(who, 'design', 'client', st.draft, { expected: st.publishedId, note: 'New brand colour' });
  assert.ok(p.ok);
  assert.deepEqual(await s.get('design', 'client'), { values: { brand: '#112233' } });
  assert.deepEqual(await s.get('design', 'admin'), { values: {} }, 'the staff panel look is separate');
  assert.equal((await s.editorState('design', 'client')).draft, null, 'publishing clears the draft');
  const v = await s.versions('design', 'client');
  assert.equal(v.length, 1);
  assert.equal(v[0]!.byName, 'Designer');
  assert.equal(v[0]!.note, 'New brand colour');
});

test('store: a stale editor cannot overwrite a newer publish; restore and "previous" add versions', { skip: skip() }, async () => {
  const s = svc(); const a = await staff(); const b = await staff();
  const start = (await s.editorState('design', 'admin')).publishedId;
  const one = await s.publish(a, 'design', 'admin', { values: { brand: '#aa0000' } }, { expected: start });
  assert.ok(one.ok);
  const stale = await s.publish(b, 'design', 'admin', { values: { brand: '#00bb00' } }, { expected: start });
  assert.deepEqual(stale, { ok: false, message: CONFIG_MESSAGES.conflict });
  const two = await s.publish(b, 'design', 'admin', { values: { brand: '#0000cc' } }, { expected: one.ok ? one.value.id : null });
  assert.ok(two.ok && one.ok);
  const back = await s.previous(a, 'design', 'admin', two.value.id);
  assert.ok(back.ok);
  assert.deepEqual(await s.get('design', 'admin'), { values: { brand: '#aa0000' } });
  const again = await s.restore(a, 'design', 'admin', two.value.id, back.value.id);
  assert.ok(again.ok);
  assert.deepEqual(await s.get('design', 'admin'), { values: { brand: '#0000cc' } });
  const hist = await s.versions('design', 'admin');
  assert.equal(hist.length, 4, 'every publish and restore is kept');
  assert.equal(hist[0]!.restoredFrom, two.value.id);
  assert.equal((await s.restore(a, 'design', 'admin', '999999999', again.value.id)).ok, false);
  const client = (await s.versions('design', 'client'))[0];
  if (client) assert.equal((await s.restore(a, 'design', 'admin', client.id, again.value.id)).ok, false, 'a version of another site cannot be restored here');
});

test('store: 5 editors publishing at once from the same version: exactly one wins', { skip: skip() }, async () => {
  const s = svc(); const who = await staff();
  const base = (await s.editorState('banners', 'all')).publishedId;
  const res = await Promise.all(Array.from({ length: 5 }, (_, i) => s.publish(who, 'banners', 'all',
    { items: [{ id: `race${i}`, on: true, audience: 'client', tone: 'info', text: { en: `Try ${i}` } }] }, { expected: base })));
  assert.equal(res.filter((r) => r.ok).length, 1);
});

test('attack: published history cannot be changed or deleted, even with direct SQL; bad data and scopes refused', { skip: skip() }, async () => {
  const s = svc(); const who = await staff();
  await assert.rejects(db!.raw(`UPDATE site_config_versions SET data = '{"values":{"brand":"#000000"}}'`, []), /kept for good/);
  await assert.rejects(db!.raw(`DELETE FROM site_config_versions`, []), /kept for good/);
  await assert.rejects(db!.raw(`TRUNCATE site_config_versions`, []), /kept for good|cannot truncate/);
  await assert.rejects(db!.raw(`INSERT INTO site_config_versions (kind, scope, data, created_by) VALUES ('design', 'all', '{}', $1)`, [who]), /site_config_scope/);
  assert.equal((await s.publish(who, 'design', 'all', { values: {} }, { expected: null })).ok, false);
  assert.equal((await s.publish(who, 'trading', 'client', {}, { expected: null })).ok, false, 'no such kind (e.g. trading switches)');
  const bad = await s.publish(who, 'design', 'client', { values: { brand: 'red;}' } }, { expected: (await s.editorState('design', 'client')).publishedId });
  assert.equal(bad.ok, false);
  assert.ok(!bad.ok && bad.errors?.brand);
  assert.equal((await s.saveDraft(who, 'navigation', 'client', { groups: {}, items: { evil: {} } })).ok, false);
  assert.equal((await s.publish(who, 'settings', 'all', { contact: {}, home: { order: [], hidden: [] } }, { expected: null, note: '<b>x</b>' })).ok, false);
});

test('store: saved looks (presets) hold design values only; shipped ones cannot be removed', { skip: skip() }, async () => {
  const s = svc(); const who = await staff();
  const p = await s.savePreset(who, 'Ocean', { values: { brand: '#0077ff' } });
  assert.ok(p.ok);
  assert.equal((await s.savePreset(who, 'Ocean', { values: {} })).ok, false, 'name taken');
  assert.equal((await s.savePreset(who, 'Premium Trading', { values: {} })).ok, false, 'shipped name');
  assert.equal((await s.savePreset(who, '<x>', { values: {} })).ok, false);
  assert.equal((await s.savePreset(who, 'Nav trick', { groups: {}, items: {} })).ok, false, 'only design values');
  const list = await s.presets();
  assert.ok(list.some((x) => x.name === 'Ocean' && !x.shipped));
  assert.deepEqual(await s.deletePreset('shipped:minimal'), { ok: false, message: CONFIG_MESSAGES.presetShipped });
  assert.ok(p.ok && (await s.deletePreset(p.value.id)).ok);
});

test('store: the site keeps the last published copy when the database is briefly away', { skip: skip() }, async () => {
  let down = false;
  const s = new SiteConfigService({ query: async (q, p) => { if (down) throw new Error('db down'); return db!.query(q, p); }, now: () => clock, ttlMs: 10 });
  const first = await s.live();
  down = true; clock += 1_000;
  assert.deepEqual(await s.live(), first);
  down = false;
});
