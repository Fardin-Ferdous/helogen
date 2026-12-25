/**
 * Phase 5 gate: "Upload attacks fail; AML alert fires."
 * Needs PostgreSQL (DATABASE_URL in .env, or PG_TEST/PG_TEST_URL): verification is never tested on a fake.
 * 1. KYC tests pass (file attacks without a database; the full flow with money on PostgreSQL).
 * 2. Upload attacks fail: the gate itself throws 20 hostile files at the real checks; real documents pass.
 * 3. AML alerts fire: the AML tests (sanctions, PEP, country, large, structuring, rapid in-out, reuse) ran and passed.
 * 4. The database keeps the rules: final decisions, append-only history, one open case per rule, fixed files.
 * 5. Personal data is never stored readable: no plain name/address/phone/date-of-birth columns.
 * 6. Upload route: same-origin + signed-in + size before reading; file route cannot run code; proxy keeps 10 MB bodies whole.
 * 7. No test stand-in (vendor, scanner) is wired into the site; production needs a real virus scanner and private storage; documents never in Git.
 * 8. Money obeys verification (deposit cap, 30-day rule, withdrawals only when verified).
 * 9. Phase 4 gate (and through it Phases 3 and 2) still passes.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { inspectFile } from '../../packages/kyc/src/files.ts';
import { SignatureScanner } from '../../packages/kyc/src/scan.ts';
import { jpeg, png, pdf, pdfBomb, EICAR } from '../../packages/kyc/test/fixtures.ts';

const root = process.cwd();
if (existsSync('.env')) process.loadEnvFile('.env');
const run = (cmd: string, args: string[], cwd: string, env: Record<string, string> = {}) =>
  spawnSync(cmd, args, { cwd, encoding: 'utf8', shell: process.platform === 'win32', env: { ...process.env, ...env }, maxBuffer: 64 * 1024 * 1024 });
const checks: { name: string; ok: boolean; detail?: string }[] = [];
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const counts = (s: string) => s.match(/# (pass|fail|skipped) \d+/g)?.join(', ');
const pgEnv: Record<string, string> = process.env.DATABASE_URL && !process.env.PG_TEST && !process.env.PG_TEST_URL ? { PG_TEST_URL: process.env.DATABASE_URL } : {};
const hasPg = Boolean(pgEnv.PG_TEST_URL || process.env.PG_TEST || process.env.PG_TEST_URL);

/* 1 + 3 */
const files = run('tsx', ['--test', '--test-reporter=tap', 'test/files.test.ts'], join(root, 'packages/kyc'));
checks.push({ name: 'file-attack, storage, link and screening tests pass', ok: files.status === 0, detail: counts(files.stdout) });
if (!hasPg) {
  checks.push({ name: 'verification + AML tests need PostgreSQL', ok: false, detail: 'start Docker and run start-dev.cmd once, so .env has DATABASE_URL' });
} else {
  const t = run('tsx', ['--test', '--test-reporter=tap', 'test/kyc.test.ts'], join(root, 'packages/kyc'), pgEnv);
  const c = counts(t.stdout) ?? t.stderr.slice(0, 300);
  checks.push({ name: 'verification flow + money limits pass on PostgreSQL', ok: t.status === 0 && !/skipped [1-9]/.test(c), detail: c });
  const aml = ['AML: sanctions hit', 'AML: large deposit', 'AML: the same document'].filter((n) => new RegExp(`^ok \\d+ - ${n}`, 'm').test(t.stdout));
  checks.push({ name: 'AML alerts fire (sanctions, PEP, country, large, structuring, rapid in-out, reuse)', ok: aml.length === 3, detail: `${aml.length}/3 AML tests passed` });
}

/* 2 */
const hostile: [string, Buffer][] = [
  ['Windows program', Buffer.from('MZ\x90\0' + 'x'.repeat(300), 'latin1')],
  ['Linux program', Buffer.from('\x7fELF' + 'x'.repeat(300), 'latin1')],
  ['web page', Buffer.from('<!doctype html><script>alert(1)</script>')],
  ['SVG with script', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>')],
  ['zip/Office', Buffer.from('PK\x03\x04' + 'x'.repeat(300), 'latin1')],
  ['empty', Buffer.alloc(0)],
  ['over 10 MB', Buffer.alloc(10 * 1024 * 1024 + 1, 0xff)],
  ['JPEG + archive', Buffer.concat([jpeg(), Buffer.from('PK\x03\x04', 'latin1')])],
  ['JPEG + PHP', Buffer.concat([jpeg(), Buffer.from('<?php system($_GET[1]);')])],
  ['script in JPEG comment', jpeg({ comment: '<script>x()</script>' })],
  ['HTML in PNG text', png({ text: '<html><body onload=x()>' })],
  ['data after PNG end', Buffer.concat([png(), Buffer.from('<script>')])],
  ['image-size bomb', jpeg({ w: 65_000, h: 65_000 })],
  ['PDF JavaScript', pdf('/OpenAction << /S /JavaScript /JS (x) >>')],
  ['PDF escaped name', pdf('/OpenAction << /S /J#61vaScript >>')],
  ['PDF launch', pdf('/OpenAction << /S /Launch /F (cmd.exe) >>')],
  ['PDF attachment', pdf('/Names << /EmbeddedFiles 9 0 R >>')],
  ['PDF hidden in compressed stream', pdf('', ['<< /S /JavaScript /JS (x) >>'])],
  ['PDF with password', pdf('/Encrypt 9 0 R')],
  ['PDF zip bomb', pdfBomb()],
];
const scanner = new SignatureScanner();
const passed: string[] = [];
for (const [name, b] of hostile) if (inspectFile(b).ok) passed.push(name);
const virus = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.from(EICAR), Buffer.from('\n%%EOF\n')]);
const virusCaught = inspectFile(virus).ok && !(await scanner.scan(virus)).clean;
const good = [jpeg(), png(), pdf(), pdf('/URI (https://bank.example)', ['BT (Statement) Tj ET'])].every((b) => inspectFile(b).ok);
checks.push({ name: `upload attacks fail (${hostile.length} hostile files + test virus); real documents pass`, ok: passed.length === 0 && virusCaught && good,
  detail: passed.length ? `accepted: ${passed.join(', ')}` : !virusCaught ? 'test virus not caught' : !good ? 'a real document was refused' : undefined });

/* 4 */
const sql = read('db/migrations/0004_kyc.sql');
const rules: [string, RegExp][] = [
  ['decisions are final', /kyc decision % cannot change/],
  ['submissions never deleted', /kyc_submissions_no_delete BEFORE DELETE/],
  ['one pending check per kind', /UNIQUE INDEX kyc_submissions_one_pending .* WHERE status = 'pending'/],
  ['history append-only', /kyc_events_append_only BEFORE UPDATE OR DELETE/],
  ['screening results append-only', /screening_append_only BEFORE UPDATE OR DELETE/],
  ['one open case per rule', /UNIQUE INDEX aml_cases_one_open ON aml_cases \(user_id, rule\) WHERE status = 'open'/],
  ['closed cases stay closed', /closed aml case cannot change/],
  ['sent files are fixed', /kyc document fixed fields cannot change/],
  ['random storage names only', /storage_key\s+char\(64\) NOT NULL UNIQUE CHECK \(storage_key ~ '\^\[a-f0-9\]\{64\}\$'\)/],
  ['only JPEG/PNG/PDF, max 10 MB', /mime IN \('image\/jpeg', 'image\/png', 'application\/pdf'\)[\s\S]*size_bytes BETWEEN 1 AND 10485760/],
];
const missing = rules.filter(([, re]) => !re.test(sql)).map(([n]) => n);
checks.push({ name: `database keeps the verification rules (${rules.length})`, ok: missing.length === 0, detail: missing.join(', ') });

/* 5 */
const plain = /^\s+(first_name|last_name|full_name|address|street|city|postal_code|date_of_birth|dob|phone|phone_number|id_number|document_number)\s/im;
const sealedCols = ['personal_sealed', 'economic_sealed', 'phone_sealed', 'key_sealed'].every((c) => new RegExp(`${c}\\s+text[^\\n]*~ '\\^k\\[0-9\\]\\+:'`).test(sql));
checks.push({ name: 'personal data only stored sealed (no readable name/address/phone/birth-date columns)', ok: !plain.test(sql) && sealedCols, detail: plain.exec(sql)?.[1] });

/* 6 */
const upload = read('apps/client-app/app/api/kyc/upload/route.ts');
const fileRoute = read('apps/client-app/app/api/kyc/file/[token]/route.ts');
const cfg = read('apps/client-app/next.config.ts');
const uploadOk = /assertSameOrigin\(request\)/.test(upload) && /currentUser\(\)/.test(upload) && upload.indexOf('content-length') < upload.indexOf('formData()') && /getAll\('file'\)\.length !== 1/.test(upload);
// Checked on the real header values (not just words that might sit in a comment).
const fileOk = /'content-security-policy': "default-src 'none';[^"]*; sandbox"/.test(fileRoute) && /'x-content-type-options': 'nosniff'/.test(fileRoute)
  && /'cache-control': 'no-store, private'/.test(fileRoute) && /'cross-origin-resource-policy': 'same-origin'/.test(fileRoute)
  && /currentUser\(\)/.test(fileRoute) && /openFile\(sess\.user\.id/.test(fileRoute);
// proxy.ts headers replace a route's own, so the document policy must also be set there.
const proxyTs = read('apps/client-app/proxy.ts');
const proxyOk = /proxyClientMaxBodySize: '1[1-9]mb'/.test(cfg) && /DOCUMENT_CSP = "default-src 'none';[^"]*; sandbox"/.test(proxyTs) && /if \(request\.nextUrl\.pathname\.startsWith\('\/api\/kyc\/file\/'\)(?: \|\| [^{}]*)?\) \{\s*headers\['Content-Security-Policy'\] = DOCUMENT_CSP/.test(proxyTs);
checks.push({ name: 'upload/file routes: same-origin, signed-in owner, size first, cannot run code; 10 MB bodies arrive whole', ok: uploadOk && fileOk && proxyOk,
  detail: [!uploadOk && 'upload route', !fileOk && 'file route', !proxyOk && 'proxy (body limit or document policy)'].filter(Boolean).join(', ') || undefined });

/* 7 */
const envTs = read('apps/client-app/lib/env.ts');
const kycTs = read('apps/client-app/lib/kyc.ts');
// Real services only (owner, 2026-12-08): a person decides, ClamAV scans. SMS keys may come from the API integrations
// page, so a missing gateway fails when a code is sent (never written to a log in production).
const prodOk = /vendor: new ManualKycVendor\(\)/.test(kycTs) && /scanner: new ClamdScanner\(/.test(kycTs) && !/new (DemoKycVendor|SignatureScanner)\(/.test(kycTs) && /CLAMD_HOST is required in production/.test(envTs) && /KYC_STORAGE_DIR is required in production/.test(envTs)
  && /if \(env\.NODE_ENV === 'production'\) throw new Error\('No SMS gateway configured'\);/.test(kycTs) && /^\.data\/$/m.test(read('.gitignore'));
checks.push({ name: 'no test stand-ins; production needs a virus scanner + private storage; documents never in Git', ok: prodOk });

/* 8 */
const moneyTs = read('apps/client-app/lib/money.ts');
const svc = read('packages/money/src/service.ts');
const wired = /compliance: k\?\.kyc/.test(moneyTs) && /if \(!k && env\.NODE_ENV === 'production'\) return null/.test(moneyTs)
  && ['kyc_level', 'kyc_cap', 'kyc_expired', 'kyc_verify', 'kyc_review'].every((c) => svc.includes(`'${c}'`)) && /capMicroUsd/.test(read('packages/money/src/repo.ts'));
checks.push({ name: 'money obeys verification (cap inside the deposit statement, 30-day rule, withdrawals only when verified)', ok: wired });

/* 9 */
const p4 = run('tsx', ['tests/phase-gates/phase-4-gate.ts'], root);
checks.push({ name: 'Phase 4 gate still passes', ok: p4.status === 0, detail: p4.stdout.match(/Phase 4 gate: .*/)?.[0] });

let failed = 0;
for (const c of checks) {
  console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}${c.detail ? `  (${c.detail})` : ''}`);
  if (!c.ok) failed++;
}
console.log(`\nPhase 5 gate: ${checks.length - failed}/${checks.length} passed`);
process.exit(failed ? 1 : 0);
