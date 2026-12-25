/**
 * Phase 7 gate: "Injection fails; provider outage handled."
 * Needs PostgreSQL (DATABASE_URL in .env, or PG_TEST/PG_TEST_URL).
 * 1. Insight tests pass on PostgreSQL, including every "GATE:" test: hostile provider content, outage
 *    (live → stale → down, breaker, timeout), never-reachable provider, no cross-user access, exact maths.
 * 2. Provider content is only ever shown as text: no raw-HTML rendering anywhere; news links only after the
 *    https + allowed-host check, and opened with noopener/noreferrer.
 * 3. The real provider adapter: https only, timeout, no redirects, JSON only, size cap; customers never call it
 *    directly (one shared cache per feed).
 * 4. No made-up content: without a real provider the pages are empty; test trades never run in production; the database
 *    refuses test trades on real accounts.
 * 5. Analytics and Performance pages and the CSV route check the signed-in customer; every Performance query
 *    is limited to the customer's own accounts in SQL.
 * 6. Closed trades are append-only in the database (no edit, delete or truncate).
 * 7. Phase 6 gate (and through it 5, 4, 3, 2) still passes.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = process.cwd();
if (existsSync('.env')) process.loadEnvFile('.env');
const run = (cmd: string, args: string[], cwd: string, env: Record<string, string> = {}) =>
  spawnSync(cmd, args, { cwd, encoding: 'utf8', shell: process.platform === 'win32', env: { ...process.env, ...env }, maxBuffer: 64 * 1024 * 1024 });
const checks: { name: string; ok: boolean; detail?: string }[] = [];
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); if (f === 'node_modules' || f === '.next' || f === 'dist') return []; return statSync(p).isDirectory() ? walk(p) : [p]; });
const counts = (s: string) => s.match(/# (pass|fail|skipped) \d+/g)?.join(', ');
const pgEnv: Record<string, string> = process.env.DATABASE_URL && !process.env.PG_TEST && !process.env.PG_TEST_URL ? { PG_TEST_URL: process.env.DATABASE_URL } : {};
const hasPg = Boolean(pgEnv.PG_TEST_URL || process.env.PG_TEST || process.env.PG_TEST_URL);

/* 1 */
if (!hasPg) checks.push({ name: 'insight tests need PostgreSQL', ok: false, detail: 'start Docker and run start-dev.cmd once, so .env has DATABASE_URL' });
else {
  const t = run('tsx', ['--test', '--test-reporter=tap', 'test/content.test.ts', 'test/performance.test.ts'], join(root, 'packages/insight'), pgEnv);
  const c = counts(t.stdout) ?? t.stderr.slice(0, 300);
  const gate = [...t.stdout.matchAll(/^ok \d+ - GATE: (.*)$/gm)].map((m) => m[1]!);
  const need = ['injection fails', 'provider outage handled', 'never-reachable provider', 'no cross-user access', 'maths exact'];
  const missing = need.filter((n) => !gate.some((g) => g.startsWith(n)));
  checks.push({ name: 'insight tests pass on PostgreSQL', ok: t.status === 0 && !/skipped [1-9]/.test(c), detail: c });
  checks.push({ name: 'injection fails, outages handled, no cross-user access, maths exact', ok: t.status === 0 && missing.length === 0, detail: missing.length ? `missing: ${missing.join(', ')}` : `${gate.length}/5 GATE tests passed` });
}

/* 2 */
const code = [...walk(join(root, 'apps')), ...walk(join(root, 'packages'))].filter((f) => /\.(ts|tsx)$/.test(f) && !/[\\/]test[\\/]/.test(f));
const rawHtml = code.filter((f) => /dangerouslySetInnerHTML|\.innerHTML\s*=|insertAdjacentHTML|document\.write\(/.test(readFileSync(f, 'utf8')));
const content = read('packages/insight/src/content.ts');
const news = read('apps/client-app/app/(app)/analytics/page.tsx');
const linkOk = /url: cleanUrl\(field\(x, 'url'\), linkHosts\)/.test(content) && /rel="noopener noreferrer nofollow external"/.test(news) && [...news.matchAll(/href=\{([^}]*)\}/g)].every((m) => m[1] === 'n.url' || m[1]!.startsWith('`/')) && /href=\{n\.url\}/.test(news);
const sanitizer = read('packages/insight/src/sanitize.ts');
const cleans = /if \(u\.protocol !== 'https:' \|\| u\.username \|\| u\.password \|\| u\.port\) return null/.test(sanitizer) && /DANGEROUS_BLOCKS/.test(sanitizer) && /INVISIBLE/.test(sanitizer) && /Object\.hasOwn\(o, key\)/.test(sanitizer);
checks.push({ name: 'provider content shown only as text; links only https on allowed hosts, opened safely', ok: rawHtml.length === 0 && linkOk && cleans, detail: rawHtml.map((f) => relative(root, f)).join(', ') || undefined });

/* 3 */
const prov = read('packages/insight/src/providers.ts');
const svc = read('packages/insight/src/service.ts');
const adapter = /redirect: 'error'/.test(prov) && /AbortSignal\.timeout\(/.test(prov) && /did not send JSON/.test(prov) && /answer too large/.test(prov) && /insight provider must use https/.test(prov);
const cached = /class CachedFeed/.test(svc) && /new CircuitBreaker\(/.test(svc) && /maxStaleMs/.test(svc) && /unusable provider answer/.test(svc);
const pagesCallProvider = code.filter((f) => /apps[\\/]client-app[\\/]app[\\/]/.test(f) && /\.fetch\((['"])(calendar|views|news)\1\)|HttpInsightProvider|DemoInsightProvider/.test(readFileSync(f, 'utf8')));
checks.push({ name: 'provider adapter: https, timeout, no redirects, JSON only, size cap; one shared cache with breaker', ok: adapter && cached && pagesCallProvider.length === 0, detail: pagesCallProvider.map((f) => relative(root, f)).join(', ') || undefined });

/* 4 */
const env = read('apps/client-app/lib/env.ts');
const lib = read('apps/client-app/lib/insight.ts');
const trades = read('scripts/dev-trades.ts');
const sql = read('db/migrations/0006_insight.sql');
const demoContent = code.filter((f) => !f.endsWith(join('insight', 'src', 'providers.ts')) && /new DemoInsightProvider\(/.test(readFileSync(f, 'utf8')));
const prod = demoContent.length === 0 && /INSIGHT_PROVIDER_URL: \{ kind: 'url', protocols: \['https:'\]/.test(env)
  && /if \(!a\.on\) return \[\];/.test(lib) && /new HttpInsightProvider\(/.test(lib)
  && /process\.env\.NODE_ENV === 'production'\) \{ console\.error\('dev:trades is for development only\.'\)/.test(trades)
  && /NEW\.source = 'demo_sim' AND a\.kind <> 'demo'/.test(sql) && /deal currency must match the account currency/.test(sql);
checks.push({ name: 'real provider or nothing: no test content; no test trades in production; database refuses test trades on real accounts', ok: prod });

/* 5 */
const pageA = read('apps/client-app/app/(app)/analytics/page.tsx');
const pageP = read('apps/client-app/app/(app)/performance/page.tsx');
const route = read('apps/client-app/app/api/performance-csv/route.ts');
const guarded = /await requireUser\(\)/.test(pageA) && /const \{ user, actor \} = await requireActorSession\(\)/.test(pageP) && /export async function requireActorSession\(\) \{\s*const \{ user, session \} = await requireUser\(\)/.test(read('apps/client-app/lib/accounts.ts')) && /svc\.overview\(user\.id/.test(pageP)
  && /if \(!sess\) return new Response\('signed out', \{ status: 401/.test(route) && /svc\.csv\(sess\.user\.id/.test(route) && /'cache-control': 'no-store'/.test(route);
const perf = read('packages/insight/src/performance.ts');
const repoBody = perf.slice(perf.indexOf('export class PerformanceRepo'), perf.indexOf('/* ---------------- service'));
const queries = [...repoBody.matchAll(/this\.q\(`([\s\S]*?)`/g)].map((m) => m[1]!);
const scoped = queries.length >= 5 && queries.every((q) => /WHERE (a\.)?user_id = \$1/.test(q) || /WHERE \$\{this\.where\}/.test(q)) && /private where = `a\.user_id = \$1 AND d\.trading_account_id = ANY\(\$2::uuid\[\]\)/.test(perf);
checks.push({ name: `pages and CSV route check the customer; all ${queries.length} Performance queries limited to own accounts in SQL`, ok: guarded && scoped });

/* 6 */
const append = /trade_deals_append_only BEFORE UPDATE OR DELETE ON trade_deals/.test(sql) && /trade_deals_no_truncate BEFORE TRUNCATE ON trade_deals/.test(sql);
checks.push({ name: 'closed trades are append-only in the database', ok: append });

/* 7 */
const p6 = run('tsx', ['tests/phase-gates/phase-6-gate.ts'], root);
checks.push({ name: 'Phase 6 gate still passes', ok: p6.status === 0, detail: p6.stdout.match(/Phase 6 gate: .*/)?.[0] });

let failed = 0;
for (const c of checks) { console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}${c.detail ? `  (${c.detail})` : ''}`); if (!c.ok) failed++; }
console.log(`\nPhase 7 gate: ${checks.length - failed}/${checks.length} passed`);
process.exit(failed ? 1 : 0);
