/**
 * Phase 2 gate: "Sign-in is safe against the common attacks."
 * 1. Identity tests pass: building blocks, storage rules, every flow, and the attack tests
 *    (credential stuffing, password spraying, session theft, two-step bypass and brute force,
 *    code/link replay, races, passkey cloning). Storage rules also run on PostgreSQL when
 *    DATABASE_URL is set (your local docker database).
 * 2. Every server action and route handler checks the session or is on the public list.
 * 3. Every JSON route handler goes through the same-origin guard.
 * 4. No secret is stored in plain text (database columns) and none is logged.
 * 5. Cookies are only set through the safe helper (HttpOnly, Secure, SameSite).
 * 6. Words: every English UI string has a Bangla version (checked by the UI tests).
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = process.cwd();
if (existsSync('.env')) process.loadEnvFile('.env');
const run = (cmd: string, args: string[], cwd: string, env: Record<string, string> = {}) =>
  spawnSync(cmd, args, { cwd, encoding: 'utf8', shell: process.platform === 'win32', env: { ...process.env, ...env } });
const checks: { name: string; ok: boolean; detail?: string }[] = [];
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (f === 'node_modules' || f === '.next') return [];
    return statSync(p).isDirectory() ? walk(p) : [p];
  });

/* 1. tests */
const pgEnv: Record<string, string> = process.env.DATABASE_URL ? { PG_TEST_URL: process.env.DATABASE_URL } : {};
const id = run('tsx', ['--test', '--test-reporter=tap', 'test/core.test.ts', 'test/repo.contract.test.ts', 'test/service.test.ts'], join(root, 'packages/identity'), pgEnv);
const counts = id.stdout.match(/# (pass|fail) \d+/g)?.join(', ');
checks.push({ name: `identity + attack tests pass${pgEnv.PG_TEST_URL ? ' (incl. PostgreSQL)' : ' (memory only; set DATABASE_URL to include PostgreSQL)'}`, ok: id.status === 0, detail: counts ?? id.stderr.slice(0, 300) });

const ui = run('tsx', ['--test', '--test-reporter=tap', 'test/i18n.test.ts', 'test/components.test.tsx'], join(root, 'packages/ui'));
checks.push({ name: 'UI tests pass (every string has Bangla, short words)', ok: ui.status === 0, detail: ui.stdout.match(/# (pass|fail) \d+/g)?.join(', ') });

/* 2 + 3. server actions and route handlers */
const app = join(root, 'apps/client-app');
const files = walk(app).filter((f) => /\.(ts|tsx)$/.test(f));
const PUBLIC_ACTIONS = new Set(['loginAction', 'mfaAction', 'signUpAction', 'verifyEmailAction', 'forgotAction', 'resetAction', 'logoutAction', 'setPrefAction', 'googleSignUpAction']);
const unguarded: string[] = [];
for (const f of files) {
  const s = readFileSync(f, 'utf8');
  if (/^['"]use server['"]/.test(s.trimStart())) {
    // A private helper in the same file that itself checks the user counts as the check (e.g. partner()).
    const helpers = [...s.matchAll(/^async function (\w+)\s*\([^)]*\)[^{]*\{([\s\S]*?)\n\}/gm)].filter((h) => /await require(User|Actor|MoneyActor)\(/.test(h[2]!)).map((h) => h[1]!);
    const checked = (body: string) => /requireUser\(|requireActor\(|requireMoneyActor\(/.test(body) || helpers.some((h) => new RegExp(`= await ${h}\\(`).test(body));
    for (const m of s.matchAll(/export async function (\w+)\s*\([^)]*\)[^{]*\{([\s\S]*?)\n\}/g)) {
      if (!PUBLIC_ACTIONS.has(m[1]!) && !checked(m[2]!)) unguarded.push(`${relative(root, f)}:${m[1]}`);
    }
    if (/export (const|let|function [^a]|class)/.test(s.replace(/export async function/g, ''))) unguarded.push(`${relative(root, f)}: non-async export in a "use server" file`);
  }
}
checks.push({ name: 'every non-public server action calls requireUser()', ok: unguarded.length === 0, detail: unguarded.join(', ') });

const routes = files.filter((f) => /[\\/]route\.ts$/.test(f) && !/[\\/]health[\\/]/.test(f));
const openRoutes = routes.filter((f) => {
  const s = readFileSync(f, 'utf8');
  // Provider webhooks are verified by signature + timestamp + replay store instead (Phase 4 gate checks them).
  if (/[\\/]api[\\/]webhooks[\\/]/.test(f) && s.includes('handleWebhook(')) return false;
  // File uploads cannot use the JSON guard; they must check the origin and the signed-in user themselves.
  const uploadGuard = /await assertSameOrigin\(request\)/.test(s) && /await currentUser\(\)/.test(s) && /content-length/.test(s);
  // Development-only form posts (the demo Google page): origin checked, and 404 in production.
  const devFormGuard = /await assertSameOrigin\(request\)/.test(s) && /env\.NODE_ENV === 'production'\) return new Response\('Not found', \{ status: 404 \}\)/.test(s);
  return /export async function (POST|PUT|PATCH|DELETE)/.test(s) && !s.includes('guarded(request') && !uploadGuard && !devFormGuard;
});
checks.push({ name: `every JSON route uses the same-origin guard (${routes.length} routes)`, ok: openRoutes.length === 0, detail: openRoutes.map((f) => relative(root, f)).join(', ') });

/* 4. secrets at rest and in logs */
const sql = readFileSync(join(root, 'db/migrations/0001_identity.sql'), 'utf8');
const plain = [...sql.matchAll(/^\s+(\w*(password|secret|token|code)\w*)\s+(text|varchar|bytea)/gim)]
  .map((m) => m[1]!)
  .filter((c) => !/_(hash|sealed)$/.test(c) && !['anti_phishing_code', 'partner_code'].includes(c));
checks.push({ name: 'no plain-text secret columns (only *_hash / *_sealed)', ok: plain.length === 0, detail: plain.join(', ') });

const leaks: string[] = [];
for (const f of [...files, ...walk(join(root, 'packages/identity/src'))]) {
  const s = readFileSync(f, 'utf8');
  for (const line of s.split('\n')) {
    if (/console\.(log|info|warn|error)/.test(line) && /(token|password|secret|challenge|code)\b/i.test(line) && !/dev-mail/.test(line)) leaks.push(`${relative(root, f)}: ${line.trim().slice(0, 80)}`);
  }
}
checks.push({ name: 'no secrets written to logs (dev-mail is development only)', ok: leaks.length === 0, detail: leaks.join(' | ') });

/* 5. cookies */
const rawCookies = files.filter((f) => !f.endsWith(join('lib', 'session.ts')) && /cookies\(\)\)?\.set\(|\.set\(COOKIES/.test(readFileSync(f, 'utf8')));
const session = readFileSync(join(app, 'lib/session.ts'), 'utf8');
const safeBase = /httpOnly: true, secure, path: '\/'/.test(session) && /__Host-/.test(session);
checks.push({ name: 'cookies only set by the safe helper (HttpOnly, Secure, __Host-)', ok: rawCookies.length === 0 && safeBase, detail: rawCookies.map((f) => relative(root, f)).join(', ') });

const html = files.filter((f) => !/[\\/]test[\\/]/.test(f) && /dangerouslySetInnerHTML|innerHTML\s*=|eval\(|new Function\(/.test(readFileSync(f, 'utf8')));
checks.push({ name: 'no raw HTML injection in the app', ok: html.length === 0, detail: html.map((f) => relative(root, f)).join(', ') });

let failed = 0;
for (const c of checks) {
  console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}${c.detail ? `  (${c.detail})` : ''}`);
  if (!c.ok) failed++;
}
console.log(`\nPhase 2 gate: ${checks.length - failed}/${checks.length} passed`);
process.exit(failed ? 1 : 0);
