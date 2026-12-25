/**
 * Phase 8 gate: "Maths exact under load."
 * Needs PostgreSQL (DATABASE_URL in .env, or PG_TEST/PG_TEST_URL).
 * 1. Social tests pass on PostgreSQL, including every "GATE:" test: 8 engines at once equal an independent bigint
 *    oracle to the cent (equity, weekly fees, returned money, copy count) with the ledger reconciled; high-water-mark
 *    fees; investor stop-loss; abuse (own strategy, others' copies, double start, pause, closed strategy).
 * 2. The database enforces the copy rules (self-copy, one active copy, fixed terms, HWM never down, copied once,
 *    settled once, fee only above HWM, append-only history, test trades on real accounts only with the flag).
 * 3. Copy money moves only through the ledger storage code; no other code writes investments, copies or settlements.
 * 4. The engine locks each investment and applies deals strictly in closing order, never past the stop level.
 * 5. Every social page and action checks the signed-in customer; a copy is read only by its owner.
 * 6. Development helpers (test provider, test trades, flag) never run in production; migrations never set the flag.
 * 7. Phase 7 gate (and through it 6, 5, 4, 3, 2) still passes.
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
if (!hasPg) checks.push({ name: 'social tests need PostgreSQL', ok: false, detail: 'start Docker and run start-dev.cmd once, so .env has DATABASE_URL' });
else {
  const t = run('tsx', ['--test', '--test-reporter=tap', 'test/social.test.ts'], join(root, 'packages/social'), pgEnv);
  const c = counts(t.stdout) ?? t.stderr.slice(0, 300);
  const gate = [...t.stdout.matchAll(/^ok \d+ - GATE: (.*)$/gm)].map((m) => m[1]!);
  const need = ['maths exact under load', 'high-water mark', 'investor stop-loss', 'abuse refused'];
  const missing = need.filter((n) => !gate.some((g) => g.startsWith(n)));
  checks.push({ name: 'social tests pass on PostgreSQL', ok: t.status === 0 && !/skipped [1-9]/.test(c), detail: c });
  checks.push({ name: 'maths exact under load (8 engines = oracle to the cent), HWM fees, stop-loss, abuse refused', ok: t.status === 0 && missing.length === 0, detail: missing.length ? `missing: ${missing.join(', ')}` : `${gate.length}/4 GATE tests passed` });
}

/* 2 */
const sql = read('db/migrations/0007_social.sql');
const rules: [string, RegExp][] = [
  ['nobody copies their own strategy', /nobody can copy their own strategy/],
  ['one active copy per strategy', /CREATE UNIQUE INDEX investments_one_active ON investments \(user_id, strategy_id\) WHERE status = 'active'/],
  ['terms fixed (fee rate, amount, stop)', /investment terms cannot change/],
  ['high-water mark never goes down', /high-water mark never goes down/],
  ['a deal is copied once', /UNIQUE \(investment_id, source_deal_id\)/],
  ['a period is settled once', /UNIQUE \(investment_id, period_key\)/],
  ['fee only above the high-water mark', /CHECK \(fee_minor = 0 OR equity_minor > hwm_before\)/],
  ['copied deals and settlements append-only', /copy_deals_append_only[\s\S]*commission_settlements_append_only/],
  ['a copy never goes below zero', /CHECK \(equity_before \+ pnl_minor >= 0\)/],
  ['investment money is customer money (never negative)', /ledger_accounts_no_negative_check CHECK \(kind NOT IN \('wallet', 'trading', 'investment'\) OR NOT allow_negative\)/],
  ['test trades on real accounts need the development flag', /test trades on real accounts need the development flag/],
  ['strategies only on own active real account', /a strategy needs the provider''s own active real account/],
];
const missingRules = rules.filter(([, re]) => !re.test(sql)).map(([n]) => n);
checks.push({ name: `database enforces the copy rules (${rules.length})`, ok: missingRules.length === 0, detail: missingRules.join(', ') || undefined });

/* 3 */
const code = [...walk(join(root, 'apps')), ...walk(join(root, 'packages')), ...walk(join(root, 'scripts'))].filter((f) => /\.(ts|tsx)$/.test(f) && !/[\\/]test[\\/]/.test(f));
const writers = code.filter((f) => !f.endsWith(join('money', 'src', 'repo.ts')) && /(INSERT INTO|UPDATE|DELETE FROM)\s+(investments|copy_deals|commission_settlements|postings|journal_entries|ledger_balances|ledger_accounts)\b/i.test(readFileSync(f, 'utf8')));
checks.push({ name: 'copy money moves only through the ledger storage code', ok: writers.length === 0, detail: writers.map((f) => relative(root, f)).join(', ') || undefined });

/* 4 */
const repo = read('packages/money/src/repo.ts');
const copyNext = repo.slice(repo.indexOf('async copyNext('), repo.indexOf('async settleCopy('));
const settle = repo.slice(repo.indexOf('async settleCopy('), repo.indexOf('async stopCopy('));
const stop = repo.slice(repo.indexOf('async stopCopy('), repo.indexOf('/* ---------------- webhooks'));
const engine = /FOR UPDATE OF i/.test(copyNext) && /ORDER BY td\.closed_at, td\.id LIMIT 1/.test(copyNext) && /b\.balance > coalesce\(i\.stop_loss_minor, 0\)/.test(copyNext)
  && /td\.opened_at >= inv\.started_at/.test(copyNext) && /FOR UPDATE OF i/.test(settle) && /FOR UPDATE OF i/.test(stop)
  && /copy that week's deals, then charge that week's fee/.test(read('packages/social/src/service.ts'));
checks.push({ name: 'engine locks each investment, copies in closing order, never past the stop level, week by week', ok: engine });

/* 5 */
const dir = 'apps/client-app/app/(app)/social';
const pages = walk(join(root, dir)).filter((f) => f.endsWith('page.tsx'));
const open = pages.filter((f) => !/await requireUser\(\)/.test(readFileSync(f, 'utf8'))).map((f) => relative(root, f));
const actions = read(`${dir}/actions.ts`);
const actionsOk = [...actions.matchAll(/export async function (\w+)\([^)]*\)[^{]*\{([\s\S]*?)\n\}/g)].every((m) => /const \{ user \} = await requireUser\(\)/.test(m[2]!));
const ownCopy = /s\.investment\(\{ userId: user\.id/.test(read(`${dir}/copies/[id]/page.tsx`)) && /WHERE i\.id = \$1 AND \(\$2::uuid IS NULL OR i\.user_id = \$2::uuid\)/.test(read('packages/social/src/repo.ts'));
checks.push({ name: `every social page (${pages.length}) and action checks the customer; a copy is read by its owner only`, ok: open.length === 0 && actionsOk && ownCopy && pages.length >= 3, detail: open.join(', ') || undefined });

/* 6 */
const devSocial = read('scripts/dev-social.ts');
const worker = read('scripts/copy-worker.ts');
const migrations = readdirSync(join(root, 'db/migrations')).filter((f) => f.endsWith('.sql')).map((f) => read(`db/migrations/${f}`)).join('\n');
const prod = /process\.env\.NODE_ENV === 'production'\) \{ console\.error\('dev:social is for development only\.'\)/.test(devSocial)
  && /const dev = process\.env\.NODE_ENV !== 'production'/.test(worker) && /if \(!dev \|\|/.test(worker)
  && !/INSERT INTO system_flags/i.test(migrations);
checks.push({ name: 'development helpers never run in production; migrations never turn on test trades', ok: prod });

/* 7 */
const p7 = run('tsx', ['tests/phase-gates/phase-7-gate.ts'], root);
checks.push({ name: 'Phase 7 gate still passes', ok: p7.status === 0, detail: p7.stdout.match(/Phase 7 gate: .*/)?.[0] });

let failed = 0;
for (const c of checks) { console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}${c.detail ? `  (${c.detail})` : ''}`); if (!c.ok) failed++; }
console.log(`\nPhase 8 gate: ${checks.length - failed}/${checks.length} passed`);
process.exit(failed ? 1 : 0);
