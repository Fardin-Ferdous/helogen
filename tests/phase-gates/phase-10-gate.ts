/**
 * Phase 10 gate, step 2: "Nobody trades without an NID checked by a person."
 * Needs PostgreSQL (DATABASE_URL in .env, or PG_TEST/PG_TEST_URL).
 * 1. The NID tests pass on PostgreSQL: deposits, transfers, withdrawals and trading wait for the approval; the name
 *    must match the profile exactly; one NID per customer (also when racing); a reason to reject; decisions final.
 * 2. The database enforces it: approving needs the staff member, an approved NID needs its number code and name,
 *    one approved NID per number, a decision and its owner can never change.
 * 3. No self-approval: the customer site has no test review page or test webhook, and builds only the manual vendor;
 *    the old test vendor is used nowhere in the apps or workers.
 * 4. The Admin CMS NID pages and action check staff and the kyc.documents permission and write the audit log.
 * 5. Phone codes go out by a real SMS gateway in production (refused to start without one).
 * 6. Step 3 — Google: the OpenID checks and account rules pass (forged tokens, login CSRF, stolen code, existing
 *    email never taken over, second step kept, races); the database keeps one Google per customer and per Google
 *    account; the demo Google is refused in production; the client secret stays on the server.
 * 7. Step 4 — content: the content tests pass on PostgreSQL (edits live within seconds, brand everywhere, unsafe
 *    texts refused, history append-only, 10 editors at once); the database keeps every change; editing needs the
 *    content.edit permission and is audited; no page of the customer site or Admin CMS has the brand written in code.
 * 8. Step 5 — live prices: the market tests pass (exact price maths, markup, Binance answers checked, jump guard,
 *    stale prices never traded, production never shows demo prices, trading switches, Admin CMS settings live within
 *    seconds, history append-only); Binance only over HTTPS to allow-listed hosts without redirects; customers never
 *    get provider prices or markup; editing needs markets.edit, the pause needs markets.pause, both audited.
 * 9. Admin CMS password sign-in: development only, rate-limited, audited, scrypt hashes only.
 * 10. Phase 9 gate (and through it 8 → 2) still passes.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
if (existsSync('.env')) process.loadEnvFile('.env');
const run = (cmd: string, args: string[], cwd: string, env: Record<string, string> = {}) =>
  spawnSync(cmd, args, { cwd, encoding: 'utf8', shell: process.platform === 'win32', env: { ...process.env, ...env }, maxBuffer: 64 * 1024 * 1024 });
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const checks: { name: string; ok: boolean; detail?: string }[] = [];
const pgEnv: Record<string, string> = process.env.DATABASE_URL && !process.env.PG_TEST && !process.env.PG_TEST_URL ? { PG_TEST_URL: process.env.DATABASE_URL } : {};
const hasPg = Boolean(pgEnv.PG_TEST_URL || process.env.PG_TEST || process.env.PG_TEST_URL);

/* 1 */
if (!hasPg) checks.push({ name: 'NID tests need PostgreSQL', ok: false, detail: 'start Docker and run start-dev.cmd once' });
else {
  const t = run('tsx', ['--test', 'test/kyc.test.ts'], join(root, 'packages/kyc'), pgEnv);
  const need = ['levels: an account can be opened', 'NID review:', 'race: the same NID', 'no self-approval:'];
  const got = need.filter((n) => new RegExp(`^ok \\d+ - ${n}`, 'm').test(t.stdout));
  checks.push({ name: 'NID: money and trading wait, exact name, one NID per customer (racing too), final decisions', ok: t.status === 0 && got.length === need.length, detail: `${got.length}/${need.length}` });
}

/* 2 */
const sql = read('db/migrations/0009_nid.sql');
const rules: [string, RegExp][] = [
  ['staff member on every manual decision', /decided_by IS NOT NULL/],
  ['approved NID keeps number code + name', /doc_number_hash IS NOT NULL AND name_on_doc_sealed IS NOT NULL/],
  ['one approved NID per number', /UNIQUE INDEX kyc_submissions_one_nid ON kyc_submissions \(doc_number_hash\) WHERE status = 'approved'/],
  ['decision cannot change', /a verification decision cannot change/],
  ['owner and kind cannot change', /a verification submission cannot be moved/],
  ['number stored only as a code', /doc_number_hash\s+char\(64\)/],
];
const missing = rules.filter(([, re]) => !re.test(sql)).map(([n]) => n);
checks.push({ name: `database enforces the NID rules (${rules.length})`, ok: !missing.length, detail: missing.join(', ') || undefined });

/* 3 */
const kycTs = read('apps/client-app/lib/kyc.ts');
const noSelf = !existsSync(join(root, 'apps/client-app/app/(app)/kyc-review')) && !existsSync(join(root, 'apps/client-app/app/api/webhooks/demo-kyc'))
  && /vendor: new ManualKycVendor\(\)/.test(kycTs) && !/new DemoKycVendor/.test(kycTs + read('apps/admin-app/lib/services.ts') + read('scripts/growth-worker.ts'))
  && /LEVELS[\s\S]*basic: \{ deposit: false, withdraw: false \}/.test(read('packages/kyc/src/config.ts'));
checks.push({ name: 'no self-approval on the customer site; basic level cannot deposit', ok: noSelf });

/* 4 */
const act = read('apps/admin-app/app/kyc-actions.ts');
const pages = ['apps/admin-app/app/(staff)/verifications/page.tsx', 'apps/admin-app/app/(staff)/verifications/[id]/page.tsx'].map(read);
const staffOk = /requireStaff\('kyc\.documents'\)/.test(act) && /staff\.audit\(/.test(act) && pages.every((p) => /requireStaff\('kyc\.documents'\)/.test(p)) && /staff\.audit\(/.test(pages[1]!);
checks.push({ name: 'Admin CMS NID review checks staff + permission and is audited', ok: staffOk });

/* 5 */
const envTs = read('apps/client-app/lib/env.ts');
checks.push({ name: 'production needs a real SMS gateway for phone codes', ok: /SMS_API_KEY and SMS_SENDER_ID are required in production/.test(envTs) && /new BulkSmsBdSender/.test(kycTs) && /redirect: 'error'/.test(read('packages/kyc/src/sms.ts')) });

/* 6 */
const gt = run('tsx', ['--test', 'test/google.test.ts'], join(root, 'packages/identity'));
const gc = gt.stdout.match(/# (pass|fail) \d+/g)?.join(', ');
checks.push({ name: 'Google sign-in: forged tokens, CSRF, stolen code, existing email, second step, races', ok: gt.status === 0 && /# pass 8/.test(gt.stdout), detail: gc });
const gsql = read('db/migrations/0010_google.sql');
const gLib = read('apps/client-app/lib/google.ts');
const demoPage = read('apps/client-app/app/(auth)/dev-google/page.tsx');
const demoRoute = read('apps/client-app/app/api/auth/google/demo/route.ts');
// Every browser-side file ('use client') of the customer site: none may mention the Google secret.
const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.name === 'node_modules' || e.name === '.next' ? [] : e.isDirectory() ? walk(join(d, e.name)) : /\.tsx?$/.test(e.name) ? [join(d, e.name)] : []);
const clientFiles = walk(join(root, 'apps/client-app')).map((f) => readFileSync(f, 'utf8')).filter((x) => /^['"]use client['"]/m.test(x)).join('\n');
const gOk = /CONSTRAINT external_identities_one_owner UNIQUE \(provider, subject\)/.test(gsql) && /CONSTRAINT external_identities_one_per_user UNIQUE \(user_id, provider\)/.test(gsql)
  && /a linked sign-in cannot be moved/.test(gsql)
  && /env\.NODE_ENV !== 'production' && env\.SESSION_SECRET\) \{\s*built = new DemoGoogle/.test(gLib)
  && /env\.NODE_ENV === 'production'\) notFound\(\)/.test(demoPage) && /env\.NODE_ENV === 'production'\) return new Response\('Not found', \{ status: 404 \}\)/.test(demoRoute) && /assertSameOrigin\(request\)/.test(demoRoute)
  && /Set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or neither/.test(envTs) && !/GOOGLE_CLIENT_SECRET/.test(clientFiles)
  && /algorithm|alg !== 'RS256'/.test(read('packages/identity/src/google.ts'));
checks.push({ name: 'Google: one link each way in the database; demo refused in production; secret stays on the server', ok: gOk });

/* 7 */
if (hasPg) {
  const ct = run('tsx', ['--test', 'test/content.test.ts'], join(root, 'packages/content'), pgEnv);
  checks.push({ name: 'content: live edits, brand everywhere, unsafe texts refused, history kept, editors racing', ok: ct.status === 0 && /# pass 5/.test(ct.stdout) && !/# skipped [1-9]/.test(ct.stdout), detail: ct.stdout.match(/# (pass|fail) \d+/g)?.join(', ') });
}
const csql = read('db/migrations/0011_content.sql');
const cact = read('apps/admin-app/app/content-actions.ts');
const brandInCode = [...walk(join(root, 'apps/client-app')), ...walk(join(root, 'apps/admin-app')), ...walk(join(root, 'packages/ui/src'))]
  .filter((f) => !/[\\/]test[\\/]/.test(f))
  .filter((f) => readFileSync(f, 'utf8').split('\n').some((l) => /Helogen|Helogen|Helogen/.test(l) && !/@helogen\/|^\s*(\/\/|\*|\/\*)|__helogen|helogen\//.test(l) && !/'brand\.(company|site|admin)': /.test(l)));
checks.push({ name: 'content: history append-only, real staff only; content.edit + audit; no brand written in page code', ok:
  /content history is append-only/.test(csql) && /updated_by\s+uuid NOT NULL REFERENCES staff_users/.test(csql) && /CREATE FUNCTION content_set/.test(csql)
  && (cact.match(/requireStaff\('content\.edit'\)/g) ?? []).length === 2 && /staff\.audit\(staff\.id, 'content\.changed'/.test(cact)
  && /'content\.edit': \['admin'\]/.test(read('packages/staff/src/config.ts')) && brandInCode.length === 0,
  detail: brandInCode.map((f) => f.slice(root.length + 1)).join(', ') || undefined });

/* 8 */
{
  const mt = run('tsx', ['--test', 'test/market.test.ts'], join(root, 'packages/market'));
  let ok = mt.status === 0 && /# pass 12/.test(mt.stdout);
  let detail = mt.stdout.match(/# (pass|fail) \d+/g)?.join(', ') ?? '';
  if (hasPg) {
    const ct = run('tsx', ['--test', 'test/config.test.ts'], join(root, 'packages/market'), pgEnv);
    ok &&= ct.status === 0 && /# pass 5/.test(ct.stdout) && !/# skipped [1-9]/.test(ct.stdout);
    detail += ` · db ${ct.stdout.match(/# (pass|fail) \d+/g)?.join(', ')}`;
  }
  checks.push({ name: 'live prices: maths, markup, Binance checks, jump guard, stale, no demo in production, switches, live settings', ok, detail });
  const msql = read('db/migrations/0012_markets.sql');
  const prov = read('packages/market/src/providers.ts');
  const route = read('apps/client-app/app/api/prices/route.ts');
  const feedSrc = read('packages/market/src/feed.ts');
  const mact = read('apps/admin-app/app/market-actions.ts');
  const mOk = /market history is append-only/.test(msql) && /a market symbol cannot be deleted/.test(msql) && /market_pause_needs_reason/.test(msql)
    && /staff_id\s+uuid NOT NULL REFERENCES staff_users/.test(msql)
    && /redirect: 'error'/.test(prov) && /protocol !== 'https:'/.test(prov) && /BINANCE_HOSTS/.test(prov)
    && /feed\.snapshot\(\)/.test(route) && !/staffSnapshot/.test(route) && /p\.live \|\| !this\.opts\.production/.test(feedSrc)
    && (mact.match(/requireStaff\('markets\.edit'\)/g) ?? []).length === 3 && (mact.match(/requireStaff\('markets\.pause'\)/g) ?? []).length === 1
    && (mact.match(/staff\.audit\(/g) ?? []).length >= 4
    && /'markets\.edit': \['admin'\]/.test(read('packages/staff/src/config.ts')) && /markets\.live_prices/.test(read('apps/client-app/lib/controls.ts'));
  checks.push({ name: 'live prices: database keeps history, HTTPS-only Binance, customers never see provider prices, permissions + audit, flag', ok: mOk });
  const svcSrc = read('packages/staff/src/service.ts');
  const adm = read('apps/admin-app/lib/services.ts');
  const pwOk = /passwordLogin: env\.ADMIN_DEV_LOGIN && env\.NODE_ENV !== 'production'/.test(adm) && /if \(!this\.cfg\.passwordLogin\) return fail\('off'/.test(svcSrc)
    && /LIMITS\.loginPerAccount/.test(svcSrc) && /'staff\.login_failed'/.test(svcSrc) && /DUMMY_HASH/.test(svcSrc)
    && /password_hash LIKE 'scrypt\$1\$%'/.test(read('db/migrations/0013_staff_password.sql'));
  checks.push({ name: 'Admin CMS password sign-in: development only, rate-limited, audited, hashes only', ok: pwOk });
}

/* 10 */
const p9 = run('tsx', ['tests/phase-gates/phase-9-gate.ts'], root);
checks.push({ name: 'Phase 9 gate still passes', ok: p9.status === 0, detail: p9.stdout.match(/Phase 9 gate: .*/)?.[0] });

let failed = 0;
for (const c of checks) { console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}${c.detail ? `  (${c.detail})` : ''}`); if (!c.ok) failed++; }
console.log(`\nPhase 10 gate: ${checks.length - failed}/${checks.length} passed`);
process.exit(failed ? 1 : 0);
