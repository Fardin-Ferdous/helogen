/** Upload attacks, file checks, scanner, encrypted storage, signed links, screening — no database needed. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectFile } from '../src/files.ts';
import { SignatureScanner, ClamdScanner } from '../src/scan.ts';
import { FsBlobStore, MemoryBlobStore, encryptFile, decryptFile, newStorageKey } from '../src/blobs.ts';
import { LinkSigner } from '../src/links.ts';
import { ListScreener, nameScore } from '../src/screening.ts';
import { jpeg, png, pdf, pdfBomb, EICAR } from './fixtures.ts';

const problem = (b: Buffer) => { const r = inspectFile(b); return r.ok ? r.mime : r.problem; };

test('real JPEG, PNG and PDF pass, whatever name or type the browser claimed', () => {
  assert.equal(problem(jpeg()), 'image/jpeg');
  assert.equal(problem(jpeg({ body: 400_000 })), 'image/jpeg');
  assert.equal(problem(png()), 'image/png');
  assert.equal(problem(pdf()), 'application/pdf');
  assert.equal(problem(pdf('/URI (https://bank.example) /OpenAction [3 0 R /Fit]')), 'application/pdf', 'plain links and open-at-page are fine');
  assert.equal(problem(pdf('', ['BT /F1 12 Tf (Statement for March) Tj ET', '4 0 obj << /Type /Font >> endobj'])), 'application/pdf', 'normal compressed content passes');
});

test('attack: other file types renamed to .jpg/.pdf are refused', () => {
  assert.equal(problem(Buffer.from('MZ\x90\x00\x03' + 'x'.repeat(200), 'latin1')), 'type', 'Windows program');
  assert.equal(problem(Buffer.from('\x7fELF' + 'x'.repeat(200), 'latin1')), 'type', 'Linux program');
  assert.equal(problem(Buffer.from('<html><script>alert(1)</script></html>')), 'type', 'web page');
  assert.equal(problem(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>')), 'type', 'SVG (can run scripts)');
  assert.equal(problem(Buffer.from('PK\x03\x04' + 'x'.repeat(200), 'latin1')), 'type', 'zip / Office file');
  assert.equal(problem(Buffer.from('GIF89a' + 'x'.repeat(200), 'latin1')), 'type');
  assert.equal(problem(Buffer.alloc(0)), 'empty');
  assert.equal(problem(Buffer.alloc(10 * 1024 * 1024 + 1, 0xff)), 'too_big');
});

test('attack: polyglots and hidden content inside real-looking images are refused', () => {
  const j = jpeg();
  assert.equal(problem(Buffer.concat([j, Buffer.from('PK\x03\x04hidden-archive', 'latin1')])), 'broken', 'archive glued after the picture');
  assert.equal(problem(Buffer.concat([j, Buffer.from('<?php system($_GET[1]); ?>')])), 'broken', 'PHP after the picture');
  assert.equal(problem(jpeg({ comment: '<script>fetch("//evil")</script>' })), 'active_content', 'script in a JPEG comment');
  assert.equal(problem(jpeg({ comment: '<?php echo 1; ?>' })), 'active_content');
  assert.equal(problem(png({ text: '<html><body onload=alert(1)>' })), 'active_content', 'HTML in a PNG text chunk');
  assert.equal(problem(Buffer.concat([png(), Buffer.from('<script>x</script>')])), 'broken', 'data after PNG end');
  assert.equal(problem(png().subarray(0, 60)), 'broken', 'cut-off PNG');
  assert.equal(problem(j.subarray(0, j.length - 2)), 'broken', 'cut-off JPEG');
  assert.equal(problem(jpeg({ w: 60_000, h: 60_000 })), 'dimensions', 'image-size bomb');
  assert.equal(problem(png({ w: 100_000, h: 100_000 })), 'dimensions');
});

test('attack: PDFs that can run code, open programs, carry files or hide those things are refused', () => {
  assert.equal(problem(pdf('/OpenAction << /S /JavaScript /JS (app.alert(1)) >>')), 'active_content');
  assert.equal(problem(pdf('/OpenAction << /S /J#61vaScript /J#53 (x) >>')), 'active_content', 'name escapes (/J#61vaScript) do not dodge it');
  assert.equal(problem(pdf('/OpenAction << /S /Launch /F (cmd.exe) >>')), 'active_content');
  assert.equal(problem(pdf('/Names << /EmbeddedFiles 9 0 R >>')), 'active_content', 'attached file');
  assert.equal(problem(pdf('/AcroForm << /XFA 9 0 R >>')), 'active_content', 'XFA form');
  assert.equal(problem(pdf('', ['11 0 obj << /S /JavaScript /JS (app.launchURL("//evil")) >> endobj'])), 'active_content', 'JavaScript hidden in a compressed object stream');
  assert.equal(problem(pdf('/Encrypt 9 0 R')), 'encrypted', 'cannot scan what we cannot read');
  assert.equal(problem(Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\n')), 'broken', 'no end marker');
  assert.equal(problem(pdfBomb()), 'broken', 'zip bomb (unpacks to 80 MB) is refused, not unpacked');
});

test('virus scan: the test virus (EICAR) is found anywhere in the file; clean files pass; scanner down = not clean', async () => {
  const s = new SignatureScanner();
  assert.deepEqual(await s.scan(jpeg()), { clean: true });
  assert.equal((await s.scan(Buffer.from(EICAR))).clean, false);
  assert.equal((await s.scan(Buffer.concat([pdf(), Buffer.from(EICAR)]))).clean, false);
  const down = new ClamdScanner('127.0.0.1', 1, 500);
  assert.equal((await down.scan(jpeg())).clean, false, 'fail closed when ClamAV cannot be reached');
});

test('storage: files are encrypted at rest under random names; wrong key or swapped file fails', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kyc-'));
  const store = new FsBlobStore(dir);
  const plain = jpeg();
  const { data, key } = encryptFile(plain, 'kyc-doc:A');
  const k = newStorageKey();
  await store.put(k, data);
  const onDisk = readFileSync(join(dir, k.slice(0, 2), k));
  assert.ok(!onDisk.includes(plain.subarray(0, 64)), 'nothing readable on disk');
  assert.deepEqual(decryptFile((await store.get(k))!, key, 'kyc-doc:A'), plain);
  assert.throws(() => decryptFile(onDisk, key, 'kyc-doc:B'), 'file moved to another document id does not open');
  assert.throws(() => decryptFile(onDisk, Buffer.alloc(32), 'kyc-doc:A'));
  assert.throws(() => decryptFile(onDisk.subarray(0, 24), key, 'kyc-doc:A'), /Not an encrypted document/, 'a file cut inside its tag is refused');
  await assert.rejects(store.put('../../etc/passwd', data), /Bad storage key/, 'path traversal impossible');
  await assert.rejects(store.get('..%2f..%2fsecret'.padEnd(64, 'a')), /Bad storage key/);
  assert.equal(await store.get('a'.repeat(64)), null);
  assert.equal(readdirSync(join(dir, k.slice(0, 2))).filter((f) => f.endsWith('.tmp')).length, 0);
  const mem = new MemoryBlobStore(); await mem.put(k, data); assert.ok(await mem.get(k));
});

test('signed links: 5 minutes, owner-bound, tamper-proof', () => {
  const s = new LinkSigner('x'.repeat(40));
  const doc = '11111111-1111-4111-8111-111111111111', user = '22222222-2222-4222-8222-222222222222', other = '33333333-3333-4333-8333-333333333333';
  const now = Date.now();
  const t = s.sign(doc, user, now);
  assert.deepEqual(s.verify(t, now + 60_000), { docId: doc, userId: user });
  assert.equal(s.verify(t, now + 301_000), null, 'expired after 5 minutes');
  assert.equal(s.verify(t.replace(user, other), now), null, 'swap the user');
  assert.equal(s.verify(t.replace(/\.(\d+)\./, (_m, e: string) => `.${Number(e) + 86400}.`), now), null, 'extend the time');
  assert.equal(s.verify(t.slice(0, -2) + 'AA', now), null);
  assert.equal(s.verify(new LinkSigner('y'.repeat(40)).sign(doc, user, now), now), null, 'other secret');
  assert.equal(s.verify('../../etc/passwd', now), null);
  assert.throws(() => new LinkSigner('short'));
});

test('screening: listed names are caught despite accents, order, hyphens and one typo; others are not', async () => {
  const sc = new ListScreener();
  const hit = async (f: string, l: string, y?: number) => (await sc.screen({ firstName: f, lastName: l, birthYear: y })).map((h) => h.entryId);
  assert.deepEqual(await hit('Zorvan', 'Mektalis', 1961), ['DS-001']);
  assert.deepEqual(await hit('Mektalis', 'Zorvan'), ['DS-001'], 'word order');
  assert.deepEqual(await hit('Zórvan', 'Mektális'), ['DS-001'], 'accents');
  assert.deepEqual(await hit('Zorvan', 'Mektalls'), ['DS-001'], 'one typo');
  assert.deepEqual(await hit('Quillon', 'Bara-strade'), ['DS-002'], 'hyphen');
  assert.deepEqual(await hit('Marisol', 'Quentaville'), ['DP-001'], 'PEP list');
  assert.deepEqual(await hit('Zorvan', 'Mektalis', 1999), [], 'birth year far off lowers the score');
  assert.deepEqual(await hit('Rahim', 'Uddin'), []);
  assert.deepEqual(await hit('Zorvan', 'Smith'), [], 'one word is not enough');
  assert.equal(nameScore('Ann Lee', 'Ana Lee'), 0, 'short words must match exactly');
});
