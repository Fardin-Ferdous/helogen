/**
 * Admin CMS content on a real PostgreSQL database: edits, rules that keep texts safe, history, reset, live refresh,
 * races, and what customers then see (t(), help articles, brand names).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { t, setContentOverrides } from '@helogen/ui';
import { kbArticle } from '@helogen/support';
import { testDb, pool, type TestDb } from '../../money/test/db.ts';
import { ContentService, CONTENT_MESSAGES } from '../src/service.ts';

const db: TestDb | null = await testDb();
after(async () => { await db?.close(); setContentOverrides({ en: {}, bn: {} }); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
let clock = Date.now();
const svc = () => new ContentService({ query: db!.query, now: () => clock });
const staff = async () => String((await db!.raw(`INSERT INTO staff_users (email, name, roles, status) VALUES ($1, 'Editor', ARRAY['admin'], 'active') RETURNING id`, [`ed.${randomBytes(5).toString('hex')}@helogen.local`]))[0]!.id);
const msg = (r: { ok: boolean } & ({ message?: string })) => (r.ok ? 'ok' : r.message);

test('brand: the company name is Helogen by default and fills every text that names it', { skip: skip() }, () => {
  setContentOverrides({ en: {}, bn: {} });
  assert.equal(t('en', 'brand.company'), 'Helogen');
  assert.equal(t('en', 'sup.team'), 'Helogen Trader team');
  assert.equal(t('bn', 'sup.team'), 'Helogen Trader টিম');
  assert.ok(!/hal(cy|og)[eo]n/i.test(kbArticle('support-pin')?.body.en.join(' ') ?? ''), 'help articles too');
  assert.ok(kbArticle('support-pin')?.body.en.join(' ').includes('Helogen Trader'));
});

test('edit: a text changes for customers; brand change flows everywhere; reset puts the shipped text back', { skip: skip() }, async () => {
  const s = svc(); const who = await staff();
  assert.deepEqual(await s.set(who, 'en', 'auth.login.title', 'Welcome to your account'), { ok: true, changed: true });
  assert.deepEqual(await s.set(who, 'en', 'brand.site', 'Helogen Markets'), { ok: true, changed: true });
  assert.deepEqual(await s.set(who, 'bn', 'brand.site', 'হ্যালোজেন মার্কেটস'), { ok: true, changed: true });
  setContentOverrides(await s.overrides());
  assert.equal(t('en', 'auth.login.title'), 'Welcome to your account');
  assert.equal(t('en', 'sup.team'), 'Helogen Markets team', 'every text using {site} follows');
  assert.equal(t('bn', 'sup.team'), 'হ্যালোজেন মার্কেটস টিম');
  assert.equal(t('en', 'sec.google.taken'), 'This Google account is already connected to another Helogen Markets account.');
  assert.deepEqual(await s.set(who, 'en', 'auth.login.title', 'Welcome to your account'), { ok: true, changed: false }, 'same text again: nothing written');
  assert.deepEqual(await s.reset(who, 'en', 'auth.login.title'), { ok: true, changed: true });
  assert.deepEqual(await s.set(who, 'en', 'brand.site', 'Helogen Trader'), { ok: true, changed: true }, 'typing the shipped text = reset');
  await s.reset(who, 'bn', 'brand.site');
  setContentOverrides(await s.overrides());
  assert.equal(t('en', 'auth.login.title'), 'Sign in');
  assert.equal(t('en', 'sup.team'), 'Helogen Trader team');
  const h = await s.history('auth.login.title');
  assert.deepEqual(h.map((x) => [x.oldValue, x.newValue]), [['Welcome to your account', null], [null, 'Welcome to your account']]);
  assert.ok(h.every((x) => x.staffId === who), 'who changed it is kept');
});

test('help articles: title and body editable; paragraphs split by a blank line', { skip: skip() }, async () => {
  const s = svc(); const who = await staff();
  assert.equal(msg(await s.set(who, 'en', 'kb.support-pin.body', 'First point.\n\nSecond point from {site}.')), 'ok');
  assert.equal(msg(await s.set(who, 'en', 'kb.support-pin.title', 'Keep safe')), 'ok');
  setContentOverrides(await s.overrides());
  const a = kbArticle('support-pin')!;
  assert.equal(a.title.en, 'Keep safe');
  assert.deepEqual(a.body.en, ['First point.', 'Second point from Helogen Trader.']);
  assert.notEqual(a.title.bn, 'Keep safe', 'Bangla untouched');
  await s.reset(who, 'en', 'kb.support-pin.body'); await s.reset(who, 'en', 'kb.support-pin.title');
});

test('attack / mistakes: unknown keys, broken placeholders, HTML, hidden characters, too long — all refused', { skip: skip() }, async () => {
  const s = svc(); const who = await staff();
  assert.equal(msg(await s.set(who, 'en', 'no.such.key', 'x')), CONTENT_MESSAGES.key);
  assert.equal(msg(await s.set(who, 'en', '__proto__', 'x')), CONTENT_MESSAGES.key);
  assert.equal(msg(await s.set(who, 'fr', 'auth.login.title', 'x')), CONTENT_MESSAGES.locale);
  assert.equal(msg(await s.set(who, 'en', 'auth.login.title', '   ')), CONTENT_MESSAGES.empty);
  assert.equal(msg(await s.set(who, 'en', 'auth.login.title', '<img src=x onerror=alert(1)>')), CONTENT_MESSAGES.chars);
  assert.equal(msg(await s.set(who, 'en', 'auth.login.title', 'Sign in ‮nigol')), CONTENT_MESSAGES.chars);
  assert.equal(msg(await s.set(who, 'en', 'auth.login.title', 'Line one\nline two')), CONTENT_MESSAGES.lines);
  assert.equal(msg(await s.set(who, 'en', 'auth.login.title', 'x'.repeat(2001))), CONTENT_MESSAGES.long);
  assert.match(String(msg(await s.set(who, 'en', 'top.notifications', 'Notifications'))), /Keep the placeholders/, '{count} removed');
  assert.match(String(msg(await s.set(who, 'en', 'top.notifications', 'You have {count} new {secret}'))), /Unknown placeholder \{secret\}/);
  assert.equal(msg(await s.set(who, 'en', 'top.notifications', '{count} new at {company}')), 'ok', 'brand placeholders are always allowed');
  await s.reset(who, 'en', 'top.notifications');
  assert.equal((await db!.raw(`SELECT count(*)::int AS n FROM site_content WHERE key IN ('no.such.key', '__proto__')`, []))[0]!.n, 0);
  await assert.rejects(db!.raw(`UPDATE site_content_history SET new_value = 'x' WHERE key = 'auth.login.title' RETURNING id`, []), /append-only/);
  await assert.rejects(db!.raw(`DELETE FROM site_content_history WHERE key = 'auth.login.title' RETURNING id`, []), /append-only/);
  await assert.rejects(db!.raw(`INSERT INTO site_content (locale, key, value, updated_by) VALUES ('en', 'a.b', 'x', gen_random_uuid()) RETURNING key`, []), /foreign key|violates/, 'only real staff can be the editor');
});

test('live: the site sees a change within the refresh time, without a restart; 10 editors at once stay consistent', { skip: skip() }, async () => {
  const site = svc(); const cms = svc(); const who = await staff();
  await site.overrides();
  await cms.set(who, 'en', 'auth.signup.title', 'Open your account');
  assert.equal((await site.overrides()).en?.['auth.signup.title'], undefined, 'cached for up to 3 seconds');
  clock += 3_100;
  assert.equal((await site.overrides()).en?.['auth.signup.title'], 'Open your account', 'then live');
  const writers = await Promise.all(Array.from({ length: 4 }, () => staff()));
  const rs = await pool(Array.from({ length: 10 }, (_, i) => () => cms.set(writers[i % 4]!, 'en', 'auth.signup.title', `Version ${i}`)), 10);
  assert.ok(rs.every((r) => r.ok), JSON.stringify(rs));
  const final = (await cms.row('en', 'auth.signup.title'))!.value;
  const hist = await cms.history('auth.signup.title', 50);
  assert.equal(hist[0]!.newValue, final, 'the newest history entry is the text on the site');
  assert.equal(hist.filter((x) => /^Version/.test(x.newValue ?? '')).length, 10, 'every change kept');
  await cms.reset(who, 'en', 'auth.signup.title');
});
