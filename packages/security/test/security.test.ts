import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanText, scanDir, shannonEntropy } from '../src/secret-scan.ts';
import { checkManifest, checkRepo } from '../src/deps-policy.ts';
import { buildCsp, securityHeaders, generateNonce } from '../src/headers.ts';

// Test fixtures are built at runtime so this file never contains a literal secret.
const fakeAws = 'AKIA' + 'Q7XK2M9PLR4TZ8WD';
const fakeGh = 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8';
const pemHeader = '-----BEGIN ' + 'RSA PRIVATE KEY-----';

test('detects common secret formats', () => {
  assert.equal(scanText(`key = "${fakeAws}"`)[0]?.rule, 'aws-access-key');
  assert.equal(scanText(`t=${fakeGh}`)[0]?.rule, 'github-token');
  assert.equal(scanText(pemHeader)[0]?.rule, 'private-key');
  const pw = ['Hk29', 'xQpL', '7vZ'].join('');
  assert.equal(scanText(`DATABASE_URL=postgres://app:${pw}@db:5432/h`)[0]?.rule, 'connection-string-password');
  const key = ['Zr8!kq2L', 'w9#Tm4Xv', '7Pb1'].join('');
  assert.equal(scanText(`const apiKey = "${key}"`)[0]?.rule, 'generic-secret-assignment');
});

test('ignores placeholders, env references and allow-listed lines', () => {
  assert.equal(scanText('DATABASE_URL=postgres://app:changeme@localhost/h').length, 0);
  assert.equal(scanText('password: "${DB_PASSWORD}"').length, 0);
  assert.equal(scanText('const token = process.env.SESSION_SECRET').length, 0);
  assert.equal(scanText(`x = "${fakeAws}" // secret-scan:allow documented test key`).length, 0);
  assert.equal(scanText('api_key = "aaaaaaaaaaaaaaaaaaaa"').length, 0, 'low entropy');
});

test('real secrets containing words like test or your are still caught', () => {
  const v1 = ['MyTest', 'Pa55w0rd', '!9xQ'].join('');
  const v2 = ['your', 'Kq8#Lm2', 'Vz9Tw4'].join('');
  assert.equal(scanText(`password = "${v1}"`).length, 1);
  assert.equal(scanText(`api_key: "${v2}"`).length, 1);
  assert.equal(scanText(`DATABASE_URL=postgres://app:${['test', 'Hk29xQ'].join('')}@db/h`).length, 1);
  assert.equal(scanText('password = "your_password_here_please"').length, 0, 'low-entropy filler still ignored');
});

test('masks secrets in output', () => {
  const f = scanText(`k=${fakeAws}`)[0]!;
  assert.ok(!f.preview.includes(fakeAws));
  assert.ok(f.preview.startsWith('AKIA'));
});

test('entropy sanity', () => {
  assert.equal(shannonEntropy(''), 0);
  assert.equal(shannonEntropy('aaaa'), 0);
  assert.ok(shannonEntropy('Zr8!kq2Lw9#Tm4Xv') > 3.5);
});

test('scanDir walks files and skips node_modules', () => {
  const d = mkdtempSync(join(tmpdir(), 'scan-'));
  mkdirSync(join(d, 'node_modules'));
  writeFileSync(join(d, 'node_modules', 'x.js'), `k="${fakeAws}"`);
  writeFileSync(join(d, 'ok.ts'), 'export const a = 1;');
  assert.equal(scanDir(d).length, 0);
  writeFileSync(join(d, 'bad.env'), `AWS_KEY=${fakeAws}`);
  const f = scanDir(d);
  assert.equal(f.length, 1);
  assert.equal(f[0]!.file, 'bad.env');
});

test('dependency policy: exact versions only', () => {
  const issues = checkManifest({
    dependencies: { a: '^1.0.0', b: '~2.1.0', c: '1.2.3', d: 'latest', e: '*', f: 'workspace:*' },
    devDependencies: { g: '1.0.0-beta.1', h: '>=1 <2' },
    peerDependencies: { react: '^19.0.0' },
  });
  assert.deepEqual(issues.map((i) => i.dep).sort(), ['a', 'b', 'd', 'e', 'h']);
});

test('dependency policy: remote sources and known-bad versions', () => {
  const issues = checkManifest({
    dependencies: { x: 'git+https://github.com/x/y.git', y: 'file:../y', 'event-stream': '3.3.6' },
  });
  assert.equal(issues.length, 3);
  assert.ok(issues.some((i) => i.problem.includes('known-compromised')));
});

test('dependency policy: repo walk', () => {
  const d = mkdtempSync(join(tmpdir(), 'deps-'));
  writeFileSync(join(d, 'package.json'), JSON.stringify({ dependencies: { ok: '1.0.0' } }));
  assert.equal(checkRepo(d).length, 0);
  mkdirSync(join(d, 'apps'));
  writeFileSync(join(d, 'apps', 'package.json'), '{ not json');
  assert.equal(checkRepo(d)[0]!.problem, 'invalid JSON');
});

test('CSP is strict and nonce-based', () => {
  const nonce = generateNonce();
  const csp = buildCsp({ nonce });
  assert.match(csp, new RegExp(`script-src 'nonce-${nonce.replace(/[+/=]/g, '\\$&')}' 'strict-dynamic'`));
  const dir = (name: string) => csp.split('; ').find((d) => d.startsWith(name + ' ')) ?? '';
  assert.ok(!dir('script-src').includes('unsafe-inline'), 'scripts never inline');
  assert.ok(!dir('style-src-elem').includes('unsafe-inline'), '<style> elements need the nonce');
  assert.equal(dir('style-src-attr'), "style-src-attr 'unsafe-inline'");
  assert.ok(!csp.includes('unsafe-eval'));
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /base-uri 'none'/);
  assert.match(csp, /upgrade-insecure-requests/);
});

test('CSP rejects weak nonces and non-https origins', () => {
  assert.throws(() => buildCsp({ nonce: 'abc' }), /nonce/);
  const csp = buildCsp({ nonce: generateNonce(), connectSrc: ['http://evil.example', 'https://api.helogen.test', 'javascript:alert(1)'] });
  assert.ok(csp.includes('https://api.helogen.test'));
  assert.ok(!csp.includes('evil.example'));
  assert.ok(!csp.includes('javascript:'));
});

test('payment iframe origin allowed only when given; admin never frames', () => {
  const n = generateNonce();
  assert.match(buildCsp({ nonce: n }), /frame-src 'none'/);
  assert.match(buildCsp({ nonce: n, frameSrc: ['https://pay.psp.test'] }), /frame-src https:\/\/pay\.psp\.test/);
  assert.match(buildCsp({ nonce: n, frameSrc: ['https://pay.psp.test'], admin: true }), /frame-src 'none'/);
});

test('security headers', () => {
  const prod = securityHeaders({ nonce: generateNonce() });
  assert.equal(prod['Strict-Transport-Security'], 'max-age=63072000; includeSubDomains; preload');
  assert.equal(prod['X-Frame-Options'], 'DENY');
  assert.equal(prod['X-Content-Type-Options'], 'nosniff');
  assert.ok(!prod['Permissions-Policy']!.includes('interest-cohort'), 'no unknown features (console noise)');
  const dev = securityHeaders({ nonce: generateNonce(), dev: true });
  assert.equal(dev['Strict-Transport-Security'], undefined);
  const admin = securityHeaders({ nonce: generateNonce(), admin: true });
  assert.equal(admin['Cache-Control'], 'no-store');
});

test('nonces are unique and 128-bit', () => {
  const set = new Set(Array.from({ length: 1000 }, generateNonce));
  assert.equal(set.size, 1000);
  assert.equal(Buffer.from(generateNonce(), 'base64').length, 16);
});

test('popups: only sign-in pages that ask for it keep the popup opener; admin never does', () => {
  const nonce = generateNonce();
  assert.equal(securityHeaders({ nonce })['Cross-Origin-Opener-Policy'], 'same-origin');
  assert.equal(securityHeaders({ nonce, popups: true })['Cross-Origin-Opener-Policy'], 'same-origin-allow-popups');
  assert.equal(securityHeaders({ nonce, popups: true, admin: true })['Cross-Origin-Opener-Policy'], 'same-origin');
  const csp = securityHeaders({ nonce, popups: true, frameSrc: ['https://helogen-trader.firebaseapp.com', 'http://evil.example'] })['Content-Security-Policy']!;
  assert.match(csp, /frame-src https:\/\/helogen-trader\.firebaseapp\.com;/);
  assert.ok(!csp.includes('evil.example'), 'plain http origins are dropped');
});
