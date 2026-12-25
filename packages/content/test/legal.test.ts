/**
 * Legal documents on a real PostgreSQL database: the approval chain, the four-eyes rule, one published version at a
 * time, history that never changes, and what the customer site gets. The database refuses every shortcut too.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { testDb, type TestDb } from '../../money/test/db.ts';
import { LegalService, LEGAL_MESSAGES, legalBlocks, cleanLegalInput } from '../src/legal.ts';

const db: TestDb | null = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
let clock = Date.now();
const svc = () => new LegalService({ query: db!.query, now: () => clock });
const staff = async (role = 'compliance') => String((await db!.raw(`INSERT INTO staff_users (email, name, roles, status) VALUES ($1, 'Legal', ARRAY[$2], 'active') RETURNING id`, [`legal.${randomBytes(5).toString('hex')}@helogen.local`, role]))[0]!.id);
const text = (title = 'Risk disclosure', body = '# Risks\n\nTrading CFDs carries a high risk of losing money.\n\n- You can lose all you put in.\n- Leverage makes losses bigger.') =>
  ({ title, body, jurisdiction: 'Bangladesh', effectiveOn: '2027-01-01', changeNote: 'First version' });
const msg = (r: { ok: boolean; message?: string }) => (r.ok ? 'ok' : r.message);

test('input: titles, bodies, dates and hidden characters are checked; the page gets headings, lists and paragraphs', () => {
  assert.equal(cleanLegalInput({ ...text(), title: 'x' }), LEGAL_MESSAGES.title);
  assert.equal(cleanLegalInput({ ...text(), body: '' }), LEGAL_MESSAGES.body);
  assert.equal(cleanLegalInput({ ...text(), body: 'Pay to ‮evil' }), LEGAL_MESSAGES.body, 'direction-changing characters are refused');
  assert.equal(cleanLegalInput({ ...text(), effectiveOn: '2027-02-30' }), LEGAL_MESSAGES.date);
  assert.equal(cleanLegalInput({ ...text(), jurisdiction: '' }), LEGAL_MESSAGES.jurisdiction);
  assert.equal(typeof cleanLegalInput({ ...text(), body: 'Line one\r\nLine two' }), 'object');
  assert.deepEqual(legalBlocks('# A\n\n## B\n\nPara <b>one</b>\nsame para\n\n- x\n- y'), [
    { kind: 'h2', text: 'A' }, { kind: 'h3', text: 'B' }, { kind: 'p', text: 'Para <b>one</b>\nsame para' }, { kind: 'ul', items: ['x', 'y'] },
  ]);
});

test('chain: author drafts and sends; only an admin approves (their own drafts too); an admin publishes; the site shows it', { skip: skip() }, async () => {
  const s = svc(); const author = await staff(); const other = await staff(); const admin = await staff('admin');
  assert.equal(await s.published('risk', 'en'), null, 'nothing published yet');
  const d = await s.createDraft(author, 'risk', 'en', text());
  assert.ok(d.ok); if (!d.ok) return;
  assert.equal(msg(await s.createDraft(other, 'risk', 'en', text())), LEGAL_MESSAGES.open, 'one version in progress per document');
  assert.equal(msg(await s.updateDraft(other, d.id, text('Changed by someone else'))), LEGAL_MESSAGES.author);
  assert.equal(msg(await s.submit(other, d.id)), LEGAL_MESSAGES.author);
  assert.equal(msg(await s.publish(admin, d.id)), LEGAL_MESSAGES.state, 'a draft cannot be published');
  assert.ok((await s.updateDraft(author, d.id, text('Risk disclosure (v1)'))).ok);
  assert.ok((await s.submit(author, d.id)).ok);
  assert.equal(msg(await s.updateDraft(author, d.id, text('Sneaky edit in review'))), LEGAL_MESSAGES.state, 'no edits once sent');
  assert.equal(msg(await s.review(author, d.id, 'approve', '')), LEGAL_MESSAGES.own, 'compliance cannot approve (only an admin)');
  assert.equal(msg(await s.review(other, d.id, 'approve', '')), LEGAL_MESSAGES.own, 'another compliance person cannot approve either');
  assert.equal((await s.get(d.id))!.status, 'in_review', 'still waiting for an admin');
  assert.equal(msg(await s.review(other, d.id, 'return', 'no')), LEGAL_MESSAGES.returnNote);
  assert.ok((await s.review(other, d.id, 'return', 'Add the leverage warning')).ok);
  assert.equal((await s.get(d.id))!.status, 'draft');
  assert.ok((await s.submit(author, d.id)).ok);
  assert.ok((await s.review(admin, d.id, 'approve', 'Checked with counsel')).ok);
  assert.ok((await s.publish(admin, d.id)).ok);
  const live = await s.published('risk', 'en');
  assert.equal(live?.version, 1);
  assert.equal(live?.title, 'Risk disclosure (v1)');
  assert.equal((await s.published('risk', 'bn'))?.locale, 'en', 'Bangla falls back to English until a Bangla text is published');
  assert.deepEqual([...(await s.publishedSlugs())], ['risk']);
  assert.equal(await s.published('../etc/passwd', 'en'), null);

  // Version 2 replaces version 1 in one step; version 1 stays in the history unchanged.
  const d2 = await s.createDraft(admin, 'risk', 'en', text('Risk disclosure (v2)'));
  assert.ok(d2.ok); if (!d2.ok) return;
  assert.ok((await s.submit(admin, d2.id)).ok);
  assert.ok((await s.review(admin, d2.id, 'approve', '')).ok, 'an admin approves their own text: no second person');
  clock += 60_000; // past the site's cache
  assert.ok((await s.publish(admin, d2.id)).ok);
  assert.equal((await s.published('risk', 'en'))?.version, 2);
  const v1 = (await s.get(d.id))!;
  assert.equal(v1.status, 'superseded');
  assert.equal(v1.title, 'Risk disclosure (v1)');
  assert.equal((await db!.raw(`SELECT count(*)::int AS n FROM legal_versions WHERE slug = 'risk' AND status = 'published'`, []))[0]!.n, 1);
  // Withdraw: the site shows nothing; a reason is needed.
  assert.equal(msg(await s.withdraw(admin, d2.id, 'no')), LEGAL_MESSAGES.reason);
  // Permission was checked for a draft, but it was published meanwhile: refused (the staff page passes what it saw).
  assert.equal(msg(await s.withdraw(admin, d2.id, 'Regulator asked for changes', 'draft')), LEGAL_MESSAGES.state);
  assert.ok((await s.withdraw(admin, d2.id, 'Regulator asked for changes', 'published')).ok);
  clock += 60_000;
  assert.equal(await s.published('risk', 'en'), null);
});

test('the database refuses shortcuts: approval by a non-admin, editing a published text, skipping steps, deleting, two live versions', { skip: skip() }, async () => {
  const s = svc(); const author = await staff(); const other = await staff('admin'); const comp = await staff();
  const d = await s.createDraft(author, 'privacy', 'en', text('Privacy policy'));
  assert.ok(d.ok); if (!d.ok) return;
  await assert.rejects(db!.raw(`UPDATE legal_versions SET status = 'published', published_by = $2, published_at = now() WHERE id = $1`, [d.id, author]), /cannot go from draft to published/);
  await db!.raw(`UPDATE legal_versions SET status = 'in_review' WHERE id = $1`, [d.id]);
  await assert.rejects(db!.raw(`UPDATE legal_versions SET status = 'approved', reviewed_by = created_by WHERE id = $1`, [d.id]), /an admin must approve/, 'the compliance author approves their own text');
  await assert.rejects(db!.raw(`UPDATE legal_versions SET status = 'approved', reviewed_by = $2 WHERE id = $1`, [d.id, comp]), /an admin must approve/, 'another compliance person approves');
  await assert.rejects(db!.raw(`UPDATE legal_versions SET status = 'approved' WHERE id = $1`, [d.id]), /an admin must approve/, 'nobody named');
  await assert.rejects(db!.raw(`UPDATE legal_versions SET body = 'changed in review' WHERE id = $1`, [d.id]), /only a draft/);
  await db!.raw(`UPDATE legal_versions SET status = 'approved', reviewed_by = $2 WHERE id = $1`, [d.id, other]);
  await db!.raw(`UPDATE legal_versions SET status = 'published', published_by = $2, published_at = now() WHERE id = $1`, [d.id, other]);
  await assert.rejects(db!.raw(`UPDATE legal_versions SET body = 'quietly changed' WHERE id = $1`, [d.id]), /only a draft/);
  await assert.rejects(db!.raw(`UPDATE legal_versions SET version = 9 WHERE id = $1`, [d.id]), /fixed/);
  await assert.rejects(db!.raw(`DELETE FROM legal_versions WHERE id = $1`, [d.id]));
  await assert.rejects(db!.raw(`INSERT INTO legal_versions (slug, locale, version, title, body, jurisdiction, effective_on, created_by, status) VALUES ('privacy', 'en', 2, 'x2x', 'b', 'BD', '2027-01-01', $1, 'published')`, [author]), /starts as a draft/);
  // A second published version of the same document is refused even by hand.
  const r2 = await db!.raw(`INSERT INTO legal_versions (slug, locale, version, title, body, jurisdiction, effective_on, created_by) VALUES ('privacy', 'en', 2, 'Privacy v2', 'b', 'BD', '2027-01-01', $1) RETURNING id`, [author]);
  const id2 = String(r2[0]!.id);
  await db!.raw(`UPDATE legal_versions SET status = 'in_review' WHERE id = $1`, [id2]);
  await db!.raw(`UPDATE legal_versions SET status = 'approved', reviewed_by = $2 WHERE id = $1`, [id2, other]);
  await assert.rejects(db!.raw(`UPDATE legal_versions SET status = 'published', published_by = $2, published_at = now() WHERE id = $1`, [id2, other]), /legal_one_published/);
});

test('race: two publishes of different versions at once leave exactly one live', { skip: skip() }, async () => {
  const s = svc(); const a = await staff(); const b = await staff('admin'); const admin = await staff('admin');
  // Two approved versions of one document (the second written by hand, as the app allows one in progress at a time).
  const d = await s.createDraft(a, 'cookies', 'en', text('Cookies v1'));
  assert.ok(d.ok); if (!d.ok) return;
  await s.submit(a, d.id); await s.review(b, d.id, 'approve', '');
  const r2 = await db!.raw(`INSERT INTO legal_versions (slug, locale, version, title, body, jurisdiction, effective_on, created_by) VALUES ('cookies', 'en', 2, 'Cookies v2', 'b', 'BD', '2027-01-01', $1) RETURNING id`, [a]);
  const id2 = String(r2[0]!.id);
  await db!.raw(`UPDATE legal_versions SET status = 'in_review' WHERE id = $1`, [id2]);
  await db!.raw(`UPDATE legal_versions SET status = 'approved', reviewed_by = $2 WHERE id = $1`, [id2, b]);
  const out = await Promise.allSettled([s.publish(admin, d.id), s.publish(admin, id2)]);
  const okCount = out.filter((o) => o.status === 'fulfilled' && o.value.ok).length;
  assert.ok(okCount >= 1);
  assert.equal((await db!.raw(`SELECT count(*)::int AS n FROM legal_versions WHERE slug = 'cookies' AND status = 'published'`, []))[0]!.n, 1);
});
