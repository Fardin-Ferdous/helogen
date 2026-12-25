/**
 * Phase 3 gate: "No cross-user access; a feed outage shows a stale banner."
 * 1. Accounts tests pass: storage rules (also on PostgreSQL when DATABASE_URL is set), service
 *    and attack tests (other user's account = not found, re-auth, limits, hostile input), feed tests
 *    (stale after 5 s, circuit breaker, timeout, nonsense prices dropped).
 * 2. Every SQL statement on account tables filters by the owner (user_id).
 * 3. Every accounts page and the prices API check the signed-in user themselves.
 * 4. The Markets panel has a banner for every bad feed state (stale, down, offline).
 * 5. Demo balances change only inside the accounts storage code (money rule 1).
 * 6. Identity (Phase 2) still passes.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = process.cwd();
if (existsSync('.env')) process.loadEnvFile('.env');
const run = (cmd: string, args: string[], cwd: string, env: Record<string, string> = {}) =>
  spawnSync(cmd, args, { cwd, encoding: 'utf8', shell: process.platform === 'win32', env: { ...process.env, ...env } });
const checks: { name: string; ok: boolean; detail?: string }[] = [];
const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  if (f === 'node_modules' || f === '.next') return [];
  return statSync(p).isDirectory() ? walk(p) : [p];
});
const counts = (s: string) => s.match(/# (pass|fail) \d+/g)?.join(', ');
const pgEnv: Record<string, string> = process.env.DATABASE_URL ? { PG_TEST_URL: process.env.DATABASE_URL } : {};
const withPg = pgEnv.PG_TEST_URL ? ' (incl. PostgreSQL)' : ' (memory only; set DATABASE_URL to include PostgreSQL)';

/* 1 */
const acc = run('tsx', ['--test', 'test/repo.contract.test.ts', 'test/service.test.ts', 'test/feed.test.ts'], join(root, 'packages/accounts'), pgEnv);
checks.push({ name: `accounts + attack + feed tests pass${withPg}`, ok: acc.status === 0, detail: counts(acc.stdout) ?? acc.stderr.slice(0, 300) });

/* 2 */
const repoSrc = readFileSync(join(root, 'packages/accounts/src/repo.ts'), 'utf8');
const pgPart = repoSrc.slice(repoSrc.indexOf('class PgAccountsRepo'));
const statements = [...pgPart.matchAll(/`([^`]*(?:trading_accounts|account_events)[^`]*)`/g)].map((m) => m[1]!);
// An INSERT that writes user_id sets the owner itself; every other read/change must filter by user_id.
const inserts = (sql: string) => /INSERT INTO (trading_accounts|account_events) \(user_id/i.test(sql);
const unscoped = statements.filter((sql) => !inserts(sql) && /\b(SELECT|UPDATE|DELETE)\b/i.test(sql) && !/user_id\s*=\s*\$\d/.test(sql));
checks.push({ name: `every account query filters by owner (${statements.length} statements)`, ok: statements.length > 5 && unscoped.length === 0, detail: unscoped.map((s) => s.slice(0, 60)).join(' | ') });

/* 3 */
const app = join(root, 'apps/client-app/app');
const pages = walk(join(app, '(app)/accounts')).filter((f) => /page\.tsx$/.test(f));
const openPages = pages.filter((f) => !/require(User|Actor|ActorSession)\(/.test(readFileSync(f, 'utf8')));
const prices = readFileSync(join(app, 'api/prices/route.ts'), 'utf8');
checks.push({ name: `every accounts page and the prices API check the user (${pages.length} pages)`, ok: pages.length >= 3 && openPages.length === 0 && /currentUser\(\)/.test(prices) && /401/.test(prices), detail: openPages.map((f) => relative(root, f)).join(', ') });

/* 4 */
const markets = readFileSync(join(app, '(app)/accounts/markets.tsx'), 'utf8');
const banners = ['stale', 'down', 'offline'].filter((v) => new RegExp(`view === '${v}' \\? <Banner`).test(markets));
checks.push({ name: 'Markets panel shows a banner for stale, down and offline', ok: banners.length === 3, detail: `found: ${banners.join(', ')}` });

/* 5 */
const appFiles = walk(join(root, 'apps')).filter((f) => /\.(ts|tsx)$/.test(f));
const balanceWriters = [...appFiles, ...walk(join(root, 'packages')).filter((f) => /\.(ts|tsx)$/.test(f) && !/[\\/]test[\\/]/.test(f))]
  .filter((f) => /demo_balance_minor\s*=/.test(readFileSync(f, 'utf8')) && !f.endsWith(join('accounts', 'src', 'repo.ts')));
checks.push({ name: 'demo balances change only in accounts storage code', ok: balanceWriters.length === 0, detail: balanceWriters.map((f) => relative(root, f)).join(', ') });

/* 6 */
const p2 = run('tsx', ['tests/phase-gates/phase-2-gate.ts'], root);
checks.push({ name: 'Phase 2 gate still passes', ok: p2.status === 0, detail: p2.stdout.match(/Phase 2 gate: .*/)?.[0] });

let failed = 0;
for (const c of checks) {
  console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}${c.detail ? `  (${c.detail})` : ''}`);
  if (!c.ok) failed++;
}
console.log(`\nPhase 3 gate: ${checks.length - failed}/${checks.length} passed`);
process.exit(failed ? 1 : 0);
