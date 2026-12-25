/**
 * Phase 4 gate: "10,000 concurrent ops: no double spend, ledger balances."
 * Needs PostgreSQL: set DATABASE_URL in .env (your Docker database) — money is never tested on a fake.
 * 1. Money tests pass (deposits with verified webhooks, every withdrawal rule, transfers, history/CSV, races, database rules).
 * 2. Stress: 10,000 operations at once → no negative balance, every entry balances, money conserved.
 * 3. The database itself has the safety rules (append-only, balanced, no overdraft, state machine, unique keys).
 * 4. No code outside the ledger storage writes to ledger tables.
 * 5. Every money request carries a one-time request key; every money page checks the user.
 * 6. Webhooks: raw body, signature + timestamp + replay checks; the test payment provider is not in the apps at all.
 * 7. Page files only export what Next.js allows (a wrong export breaks the production build).
 * 8. The site reads the project's .env in development (otherwise it silently runs on memory storage).
 * 9. Phase 3 gate (and through it Phase 2) still passes.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = process.cwd();
if (existsSync('.env')) process.loadEnvFile('.env');
const run = (cmd: string, args: string[], cwd: string, env: Record<string, string> = {}) =>
  spawnSync(cmd, args, { cwd, encoding: 'utf8', shell: process.platform === 'win32', env: { ...process.env, ...env }, maxBuffer: 64 * 1024 * 1024 });
const checks: { name: string; ok: boolean; detail?: string }[] = [];
const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  if (f === 'node_modules' || f === '.next') return [];
  return statSync(p).isDirectory() ? walk(p) : [p];
});
const counts = (s: string) => s.match(/# (pass|fail|skipped) \d+/g)?.join(', ');
const pgEnv: Record<string, string> = process.env.DATABASE_URL ? { PG_TEST_URL: process.env.DATABASE_URL } : {};
const hasPg = Boolean(pgEnv.PG_TEST_URL || process.env.PG_TEST || process.env.PG_TEST_URL);

/* 1 + 2 */
if (!hasPg) {
  checks.push({ name: 'money tests need PostgreSQL', ok: false, detail: 'start Docker and run start-dev.cmd once, so .env has DATABASE_URL' });
} else {
  const t = run('tsx', ['--test', '--test-reporter=tap', 'test/money.test.ts'], join(root, 'packages/money'), pgEnv);
  const c = counts(t.stdout) ?? t.stderr.slice(0, 300);
  checks.push({ name: 'money + attack tests pass on PostgreSQL', ok: t.status === 0 && !/skipped [1-9]/.test(c), detail: c });
  const s = run('tsx', ['--test', '--test-reporter=tap', 'test/stress.test.ts'], join(root, 'packages/money'), { ...pgEnv, STRESS_OPS: process.env.STRESS_OPS ?? '10000' });
  const line = s.stdout.match(/\[stress\][^\n]*/)?.[0];
  checks.push({ name: `${process.env.STRESS_OPS ?? '10000'} concurrent operations: no double spend, ledger balances`, ok: s.status === 0 && !/skipped [1-9]/.test(counts(s.stdout) ?? ''), detail: line ?? counts(s.stdout) ?? s.stderr.slice(0, 300) });
}

/* 3 */
const sql = readFileSync(join(root, 'db/migrations/0003_ledger.sql'), 'utf8');
const rules: [string, RegExp][] = [
  ['append-only journal', /journal_entries_append_only BEFORE UPDATE OR DELETE/],
  ['append-only postings', /postings_append_only BEFORE UPDATE OR DELETE/],
  ['no truncate', /postings_no_truncate BEFORE TRUNCATE/],
  ['balanced entries', /CONSTRAINT TRIGGER postings_balanced/],
  ['no negative customer balance', /CHECK \(allow_negative OR balance >= 0\)/],
  ['currency match', /postings_currency BEFORE INSERT/],
  ['state machine', /withdrawals_status BEFORE UPDATE/],
  ['fixed amount/owner checked on every update', /checked first, on EVERY update/],
  ['unique request keys', /idempotency_key\s+text NOT NULL UNIQUE/],
  ['webhook replay store', /PRIMARY KEY \(provider, event_id\)/],
];
const missing = rules.filter(([, re]) => !re.test(sql)).map(([n]) => n);
checks.push({ name: `database enforces the money rules (${rules.length} rules)`, ok: missing.length === 0, detail: missing.join(', ') });

/* 4 */
const code = [...walk(join(root, 'apps')), ...walk(join(root, 'packages'))].filter((f) => /\.(ts|tsx)$/.test(f) && !/[\\/]test[\\/]/.test(f));
const writers = code.filter((f) => !f.endsWith(join('money', 'src', 'repo.ts')) && /(INSERT INTO|UPDATE|DELETE FROM)\s+(postings|journal_entries|ledger_balances|ledger_accounts)\b/i.test(readFileSync(f, 'utf8')));
checks.push({ name: 'only the ledger storage code writes ledger tables', ok: writers.length === 0, detail: writers.map((f) => relative(root, f)).join(', ') });

/* 5 */
const actions = readFileSync(join(root, 'apps/client-app/app/(app)/money-actions.ts'), 'utf8');
const keyed = ['startDeposit', 'requestWithdrawal', 'transfer'].filter((fn) => new RegExp(`\\.${fn}\\(moneyActor, \\{[^}]*idempotencyKey: str\\(fd, 'key'`).test(actions));
const app = join(root, 'apps/client-app/app');
const moneyPages = ['deposit', 'withdraw', 'transfer', 'history', 'pay'].flatMap((d) => walk(join(app, '(app)', d))).filter((f) => /page\.tsx$/.test(f));
const open = moneyPages.filter((f) => !/requireMoneyActor\(/.test(readFileSync(f, 'utf8')));
checks.push({ name: `money requests carry a one-time key; ${moneyPages.length} money pages check the user`, ok: keyed.length === 3 && open.length === 0 && moneyPages.length >= 6, detail: `keyed: ${keyed.join(', ')}${open.length ? `; open: ${open.map((f) => relative(root, f)).join(', ')}` : ''}` });

/* 6 */
// No provider webhook route exists today (MetaMask is read on-chain, bank transfers are approved by staff). Any route
// added under api/webhooks must read the raw body and hand it to handleWebhook().
const hookDir = join(app, 'api/webhooks');
const hooks = existsSync(hookDir) ? walk(hookDir).filter((f) => /[\\/]route\.ts$/.test(f)).map((f) => readFileSync(f, 'utf8')) : [];
const psp = readFileSync(join(root, 'packages/money/src/psp.ts'), 'utf8');
const testPsp = code.filter((f) => !f.endsWith(join('money', 'src', 'psp.ts')) && /new DemoPsp\(/.test(readFileSync(f, 'utf8')));
const hookOk = hooks.every((h) => /request\.text\(\)/.test(h) && /handleWebhook\(/.test(h)) && /timingSafeEqual/.test(psp) && /WEBHOOK_WINDOW_MS = 5 \* 60_000/.test(psp)
  && /firstTimeEvent/.test(readFileSync(join(root, 'packages/money/src/service.ts'), 'utf8')) && testPsp.length === 0;
checks.push({ name: 'webhooks: raw body, signature, 5-minute window, replay store; no test payment provider in the apps', ok: hookOk, detail: testPsp.map((f) => relative(root, f)).join(', ') || undefined });

/* 7 */
const allowed = new Set(['default', 'metadata', 'generateMetadata', 'viewport', 'generateViewport', 'dynamic', 'revalidate', 'fetchCache', 'runtime', 'preferredRegion', 'maxDuration', 'generateStaticParams', 'dynamicParams', 'experimental_ppr']);
const badExports: string[] = [];
for (const f of walk(join(root, 'apps')).filter((x) => /[\\/](page|layout|not-found)\.tsx$/.test(x))) {
  for (const m of readFileSync(f, 'utf8').matchAll(/export (?:async )?(?:function|const|let|class) (\w+)/g)) if (!allowed.has(m[1]!)) badExports.push(`${relative(root, f)}:${m[1]}`);
}
checks.push({ name: 'page files only export what Next.js allows', ok: badExports.length === 0, detail: badExports.join(', ') });

/* 8 */
const nextCfg = readFileSync(join(root, 'apps/client-app/next.config.ts'), 'utf8');
checks.push({ name: 'site reads the project .env in development (no silent memory storage)', ok: /loadEnvFile\(/.test(nextCfg) && /'\.\.\/\.\.\/\.env'/.test(nextCfg) && /NODE_ENV !== 'production'/.test(nextCfg) });

/* 9 */
const p3 = run('tsx', ['tests/phase-gates/phase-3-gate.ts'], root);
checks.push({ name: 'Phase 3 gate still passes', ok: p3.status === 0, detail: p3.stdout.match(/Phase 3 gate: .*/)?.[0] });

let failed = 0;
for (const c of checks) {
  console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}${c.detail ? `  (${c.detail})` : ''}`);
  if (!c.ok) failed++;
}
console.log(`\nPhase 4 gate: ${checks.length - failed}/${checks.length} passed`);
process.exit(failed ? 1 : 0);
