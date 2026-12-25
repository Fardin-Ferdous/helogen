/**
 * Partner marketing tools (Step 21): banners read from their bytes, texts cleaned, campaigns per partner with a cap,
 * clicks counted per day and hashed visitor (no IP stored), sign-ups only for a new customer with the partner's code.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { LedgerRepo } from '../../money/src/repo.ts';
import { testDb, newUser, type TestDb } from '../../money/test/db.ts';
import { GrowthRepo } from '../src/growth-repo.ts';
import { GrowthService } from '../src/growth.ts';
import { MarketingService, imageInfo } from '../src/marketing.ts';

const db: TestDb | null = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const raw = (sql: string, p: unknown[] = []) => db!.raw(sql, p);
const one = async (sql: string, p: unknown[] = []) => (await raw(sql, p))[0]!;
const key = () => randomBytes(6).toString('hex');

/** A real PNG of w × h (grey), padded past the 100-byte minimum. */
function png(w: number, h: number): Uint8Array {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t: string, d: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 0;
  const rows = Buffer.alloc((w + 1) * h, 0x80); for (let y = 0; y < h; y++) rows[y * (w + 1)] = 0;
  const text = chunk('tEXt', Buffer.from('Comment\0' + 'x'.repeat(80)));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), text, chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

test('image type is read from the bytes', () => {
  assert.deepEqual(imageInfo(png(728, 90)), { mime: 'image/png', width: 728, height: 90 });
  const jpeg = Buffer.alloc(200); jpeg.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10], 0); jpeg.set([0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0xfa, 0x01, 0x2c], 20);
  assert.deepEqual(imageInfo(jpeg), { mime: 'image/jpeg', width: 300, height: 250 });
  const webp = Buffer.alloc(200); webp.write('RIFF', 0); webp.write('WEBP', 8); webp.write('VP8X', 12); webp.writeUIntLE(159, 24, 3); webp.writeUIntLE(599, 27, 3);
  assert.deepEqual(imageInfo(webp), { mime: 'image/webp', width: 160, height: 600 });
  assert.equal(imageInfo(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'.padEnd(200))), null);
  assert.equal(imageInfo(Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(200)])), null);
  assert.equal(imageInfo(png(5000, 10)), null, 'too wide');
  assert.equal(imageInfo(png(10, 10).slice(0, 50)), null, 'too short');
});

test('marketing tools on PostgreSQL', { skip: skip() }, async () => {
  const audits: string[] = [];

  const g = new GrowthService({ repo: new GrowthRepo(db!.query), ledger: new LedgerRepo(db!.query), compliance: { allowance: async () => ({ withdraw: 'ok' as const }) } });
  const m = new MarketingService({ query: db!.query, clickKey: randomBytes(32).toString('hex'), inviteCode: (u) => g.inviteCode(u), audit: async (_s, a, t) => { audits.push(`${a}:${t}`); } });
  assert.throws(() => new MarketingService({ query: db!.query, clickKey: 'short', inviteCode: (u) => g.inviteCode(u) }), /32/);
  const s = { id: String((await one(`INSERT INTO staff_users (email, name, roles, status) VALUES ($1, 'C', '{compliance}', 'active') RETURNING id`, [`c${key()}@helogen.test`])).id) };

  // Materials.
  assert.equal((await m.addText(s, { title: 'x', body: 'Trade with us' })).ok, false);
  assert.equal((await m.addText(s, { title: 'Intro', body: '<script>alert(1)</script>' })).ok, false);
  const t = await m.addText(s, { title: 'Intro text', body: 'Open an account in minutes.\nLow spreads.' });
  assert.ok(t.ok);
  assert.match(JSON.stringify(await m.addBanner(s, { title: 'Bad', bytes: Buffer.from('not an image'.padEnd(300)) })), /PNG, JPEG or WebP/);
  assert.match(JSON.stringify(await m.addBanner(s, { title: 'Big', bytes: Buffer.alloc(900_001) })), /900 KB/);
  assert.match(JSON.stringify(await m.addBanner(s, { title: 'None', bytes: null })), /Choose/);
  const b = await m.addBanner(s, { title: 'Leaderboard', bytes: png(728, 90) });
  assert.ok(b.ok);
  if (!b.ok || !t.ok) return;
  assert.deepEqual((await m.assets({ activeOnly: true })).map((a) => [a.kind, a.width, a.height]).sort(), [['banner', 728, 90], ['text', null, null]]);
  assert.equal((await m.bannerFile(b.id, { includeArchived: false }))?.mime, 'image/png');
  assert.equal(await m.bannerFile(t.id, { includeArchived: false }), null, 'a text has no file');
  assert.equal(await m.bannerFile("x' OR 1=1 --", { includeArchived: true }), null);
  await assert.rejects(raw(`UPDATE marketing_assets SET title = 'Changed' WHERE id = $1`, [b.id]), /only be archived/);
  await assert.rejects(raw(`DELETE FROM marketing_assets WHERE id = $1`, [b.id]));
  await assert.rejects(raw(`INSERT INTO marketing_assets (kind, title, mime, data, width, height, created_by) VALUES ('banner', 'Fake', 'image/svg+xml', $1, 1, 1, $2)`, [Buffer.alloc(200), s.id]));
  assert.equal(await m.archiveAsset(s, b.id), true);
  assert.equal(await m.archiveAsset(s, b.id), false);
  assert.equal(await m.bannerFile(b.id, { includeArchived: false }), null, 'partners cannot get an archived banner');
  assert.ok(await m.bannerFile(b.id, { includeArchived: true }));
  assert.deepEqual(audits, [`marketing.asset_added:${t.id}`, `marketing.asset_added:${b.id}`, `marketing.asset_archived:${b.id}`]);

  // A partner and their links.
  const ib = (await newUser(db!.raw)).id;
  const waiting = (await newUser(db!.raw)).id;
  assert.ok((await g.applyPartner({ userId: ib, emailVerified: true }, { website: 'fxschool.example.com', plan: 'I teach a weekly trading class online.' })).ok);
  assert.ok((await g.applyPartner({ userId: waiting, emailVerified: true }, { website: 'other.example.com', plan: 'I run a trading blog with weekly posts.' })).ok);
  assert.ok(await g.decidePartner(s, ib, 'approve', '5'));
  assert.match(JSON.stringify(await m.createCampaign(waiting, { name: 'Blog' })), /active partners/);
  assert.match(JSON.stringify(await m.createCampaign(ib, { name: '<b>' })), /name/);
  const c = await m.createCampaign(ib, { name: 'YouTube channel' });
  assert.ok(c.ok && /^[a-z0-9]{10}$/.test(c.code));
  if (!c.ok) return;
  for (let i = 0; i < 49; i++) assert.ok((await m.createCampaign(ib, { name: `Link ${i}` })).ok);
  assert.match(JSON.stringify(await m.createCampaign(ib, { name: 'One too many' })), /up to 50/);
  const list = await m.campaigns(ib);
  assert.equal(list.length, 50);
  assert.equal(await m.archiveCampaign(waiting, list[0]!.id), false, 'only the owner archives');
  assert.equal(await m.archiveCampaign(ib, list.find((x) => x.code !== c.code)!.id), true);
  assert.ok((await m.createCampaign(ib, { name: 'After archive' })).ok);
  await assert.rejects(raw(`UPDATE campaigns SET partner_id = $2 WHERE code = $1`, [c.code, waiting]), /only be archived/);

  // Clicks: per day and hashed visitor; no IP stored; closed links count nothing.
  const r1 = await m.click(c.code, '203.0.113.7');
  assert.ok(r1);
  const pc = r1!.partnerCode;
  assert.equal(pc, await g.inviteCode(ib));
  await m.click(c.code, '203.0.113.7');
  await m.click(c.code, '198.51.100.9');
  assert.equal(await m.click('ZZZZZZZZZZ', '1.1.1.1'), null);
  assert.equal(await m.click("aaaa' OR 1", '1.1.1.1'), null);
  assert.equal(await m.click('aaaaaaaaaa', '1.1.1.1'), null, 'unknown code');
  const rows = await raw(`SELECT visitor, clicks FROM campaign_clicks k JOIN campaigns c ON c.id = k.campaign_id WHERE c.code = $1 ORDER BY clicks DESC`, [c.code]);
  assert.deepEqual(rows.map((r) => Number(r.clicks)), [2, 1]);
  // A 64-character hex hash only: the address itself is never stored. (The old check "no '203' anywhere" failed on
  // days when the random-looking hash happened to contain those three digits.)
  assert.ok(rows.every((r) => /^[0-9a-f]{64}$/.test(String(r.visitor)) && !String(r.visitor).includes('203.0.113.7') && !String(r.visitor).includes('198.51.100.9')));
  assert.notEqual(m.visitor('203.0.113.7', '2026-01-01'), m.visitor('203.0.113.7', '2026-01-02'), 'not linkable across days');

  // Sign-ups: only a new customer with this partner's code.
  const fresh = String((await one(`INSERT INTO users (email, country, password_hash, terms_accepted_at, partner_code) VALUES ($1, 'BD', 'scrypt$x', now(), $2) RETURNING id`, [`n${key()}@example.com`, pc])).id);
  const other = String((await one(`INSERT INTO users (email, country, password_hash, terms_accepted_at) VALUES ($1, 'BD', 'scrypt$x', now()) RETURNING id`, [`o${key()}@example.com`])).id);
  const old = String((await one(`INSERT INTO users (email, country, password_hash, terms_accepted_at, partner_code, created_at) VALUES ($1, 'BD', 'scrypt$x', now(), $2, now() - interval '2 hours') RETURNING id`, [`l${key()}@example.com`, pc])).id);
  const email = String((await one(`SELECT email FROM users WHERE id = $1`, [fresh])).email);
  assert.equal(await m.signup({ email: email.toUpperCase() }, c.code), true);
  assert.equal(await m.signup({ email }, c.code), false, 'once');
  assert.equal(await m.signup({ id: other }, c.code), false, 'no partner code');
  assert.equal(await m.signup({ id: old }, c.code), false, 'not new');
  assert.equal(await m.signup({ id: ib }, c.code), false);
  await assert.rejects(raw(`INSERT INTO campaign_signups (user_id, campaign_id) SELECT $1, id FROM campaigns WHERE code = $2`, [other, c.code]), /needs a new customer/);
  const mine = (await m.campaigns(ib)).find((x) => x.code === c.code)!;
  assert.deepEqual([mine.clicks, mine.visitors, mine.signups, mine.depositors], [3, 2, 1, 0]);
  assert.ok((await m.allCampaigns()).some((x) => x.code === c.code && x.partnerId === ib));
  assert.deepEqual(await m.campaigns(waiting), []);
});
