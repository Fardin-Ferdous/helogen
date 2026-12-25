/**
 * Phase 6 gate: "One admin alone cannot move money."
 * Needs PostgreSQL (DATABASE_URL in .env, or PG_TEST/PG_TEST_URL).
 * 1. Back-office tests pass on PostgreSQL, including every "GATE:" test (withdrawals, adjustments, switches,
 *    exports, access changes, disabled approvers) — one person alone is refused in the app AND in the database.
 * 2. The database enforces the two-person rules and the audit chain (10 rules).
 * 3. Every back-office page, action and route checks the staff member itself; JSON routes are same-origin.
 * 4. Production: security keys only (no synced passkeys, no test links), network allow-list, own domain, no test stand-ins.
 * 5. Staff and customer sessions are separate (different cookie, strict same-site).
 * 6. No back-office code writes money tables except through the ledger's own functions; admins hold no money permission.
 * 7. Phase 5 gate (and through it 4, 3, 2) still passes.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { PERMISSIONS } from '../../packages/staff/src/config.ts';

const root = process.cwd();
if (existsSync('.env')) process.loadEnvFile('.env');
const run = (cmd: string, args: string[], cwd: string, env: Record<string, string> = {}) =>
  spawnSync(cmd, args, { cwd, encoding: 'utf8', shell: process.platform === 'win32', env: { ...process.env, ...env }, maxBuffer: 64 * 1024 * 1024 });
const checks: { name: string; ok: boolean; detail?: string }[] = [];
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); if (f === 'node_modules' || f === '.next') return []; return statSync(p).isDirectory() ? walk(p) : [p]; });
const counts = (s: string) => s.match(/# (pass|fail|skipped) \d+/g)?.join(', ');
const pgEnv: Record<string, string> = process.env.DATABASE_URL && !process.env.PG_TEST && !process.env.PG_TEST_URL ? { PG_TEST_URL: process.env.DATABASE_URL } : {};
const hasPg = Boolean(pgEnv.PG_TEST_URL || process.env.PG_TEST || process.env.PG_TEST_URL);

/* 1 */
if (!hasPg) checks.push({ name: 'back-office tests need PostgreSQL', ok: false, detail: 'start Docker and run start-dev.cmd once, so .env has DATABASE_URL' });
else {
  const t = run('tsx', ['--test', 'test/staff.test.ts'], join(root, 'packages/staff'), pgEnv);
  const c = counts(t.stdout) ?? t.stderr.slice(0, 300);
  const gateTests = [...t.stdout.matchAll(/^ok \d+ - GATE: /gm)].length;
  checks.push({ name: 'back-office tests pass on PostgreSQL', ok: t.status === 0 && !/skipped [1-9]/.test(c), detail: c });
  checks.push({ name: 'one person alone cannot move money: withdrawals, adjustments, switches, exports, access, disabled approvers', ok: t.status === 0 && gateTests === 4, detail: `${gateTests}/4 GATE tests passed` });
}

/* 2 */
const sql = read('db/migrations/0005_staff.sql');
const rules: [string, RegExp][] = [
  ['requester cannot vote', /requester cannot vote on their own request/],
  ['executing needs an active second person', /v\.staff_id <> NEW\.requested_by AND s\.status = 'active'[\s\S]*needs an approval from a second person/],
  ['what was asked cannot change', /approval request fixed fields cannot change/],
  ['requests and votes are never deleted or edited', /approval_requests_no_delete BEFORE DELETE[\s\S]*approval_votes_append_only BEFORE UPDATE OR DELETE/],
  ['switches change only by executed approval', /switch changes need an executed two-person approval/],
  ['balance adjustments need an executed approval', /balance adjustments need an executed two-person approval/],
  ['withdrawal approvers must be staff', /withdrawal_approvals_staff FOREIGN KEY \(approver_id\) REFERENCES staff_users\(id\)/],
  ['audit rows chained by hash', /NEW\.hash := audit_row_hash\(NEW\.prev_hash/],
  ['audit log append-only, no truncate', /audit_log_append_only BEFORE UPDATE OR DELETE[\s\S]*audit_log_no_truncate BEFORE TRUNCATE/],
  ['one audit writer at a time', /pg_advisory_xact_lock/],
];
const missing = rules.filter(([, re]) => !re.test(sql)).map(([n]) => n);
checks.push({ name: `database enforces the two-person rules and the audit chain (${rules.length})`, ok: missing.length === 0, detail: missing.join(', ') });

/* 3 */
const admin = join(root, 'apps/admin-app');
const files = walk(admin).filter((f) => /\.(ts|tsx)$/.test(f));
const open: string[] = [];
const PUBLIC_ACTIONS = new Set(['devLinkAction', 'devSignInAction', 'passwordSignInAction']); // development-only sign-in; each refuses when switched off
for (const m of read('apps/admin-app/app/actions.ts').matchAll(/export async function (\w+)\([^)]*\)[^{]*\{([\s\S]*?)\n\}/g)) {
  if (!PUBLIC_ACTIONS.has(m[1]!) && !/requireStaff\(/.test(m[2]!)) open.push(`action ${m[1]}`);
}
for (const f of files.filter((x) => /[\\/]\(staff\)[\\/].*page\.tsx$/.test(x))) if (!/requireStaff\(/.test(readFileSync(f, 'utf8'))) open.push(relative(root, f));
for (const f of files.filter((x) => /[\\/]route\.ts$/.test(x) && !/[\\/]health[\\/]/.test(x))) {
  const s = readFileSync(f, 'utf8');
  if (/export async function (POST|PUT|PATCH|DELETE)/.test(s) && !s.includes('guarded(request')) open.push(relative(root, f));
  if (/export async function GET/.test(s) && !/requireStaff\(/.test(s)) open.push(relative(root, f));
}
const devActions = read('apps/admin-app/app/actions.ts');
const devGuarded = /devLoginLink\(/.test(devActions) && /if \(!this\.cfg\.devLogin\) return null/.test(read('packages/staff/src/service.ts'));
const pageCount = files.filter((x) => /[\\/]\(staff\)[\\/].*page\.tsx$/.test(x)).length;
checks.push({ name: `every back-office page (${pageCount}), action and route checks the staff member`, ok: open.length === 0 && devGuarded && pageCount >= 9, detail: open.join(', ') || undefined });

/* 4 */
const env = read('apps/admin-app/lib/env.ts');
const svc = read('apps/admin-app/lib/services.ts');
const proxy = read('apps/admin-app/proxy.ts');
const prod = /ADMIN_DEV_LOGIN must be off in production/.test(env) && /'ADMIN_ALLOWED_IPS'/.test(env) && /needs its own domain/.test(env) && /Test payment\/verification secrets must not be set in production/.test(env)
  && /hardwareOnly: env\.NODE_ENV === 'production'/.test(svc) && /devLogin: env\.ADMIN_DEV_LOGIN && env\.NODE_ENV !== 'production'/.test(svc)
  && /if \(!allowed\(request\)\) return new NextResponse\('Not found', \{ status: 404/.test(proxy) && /return process\.env\.NODE_ENV !== 'production'/.test(proxy)
  && /this\.cfg\.hardwareOnly && reg\.backupEligible/.test(read('packages/staff/src/service.ts'));
checks.push({ name: 'production: security keys only, no test links, network allow-list, own domain, no test stand-ins', ok: prod });

/* 5 */
const adminCookie = read('apps/admin-app/lib/session.ts');
const clientCookie = read('apps/client-app/lib/session.ts');
const sep = /STAFF_COOKIE = secure \? '__Host-hs_s' : 'hs_s'/.test(adminCookie) && /sameSite: 'strict'/.test(adminCookie) && /session: name\('hx_s'\)/.test(clientCookie);
checks.push({ name: 'staff and customer sessions are separate (own cookie, strict same-site, 15-minute idle)', ok: sep && /idleMs: 15 \* 60_000/.test(read('packages/staff/src/config.ts')) });

/* 6 */
const writers = files.filter((f) => /(INSERT INTO|UPDATE|DELETE FROM)\s+(postings|journal_entries|ledger_balances|ledger_accounts|deposits|withdrawals|withdrawal_approvals|transfers|kill_switches|approval_requests|approval_votes|audit_log)\b/i.test(readFileSync(f, 'utf8')));
const adminNoMoney = !(PERMISSIONS['withdrawals.approve'] as readonly string[]).includes('admin') && !(PERMISSIONS['adjustments.request'] as readonly string[]).includes('admin');
checks.push({ name: 'back-office code never writes money, approval or audit tables directly; admins have no money permission', ok: writers.length === 0 && adminNoMoney, detail: writers.map((f) => relative(root, f)).join(', ') || undefined });

/* 7 */
const p5 = run('tsx', ['tests/phase-gates/phase-5-gate.ts'], root);
checks.push({ name: 'Phase 5 gate still passes', ok: p5.status === 0, detail: p5.stdout.match(/Phase 5 gate: .*/)?.[0] });

let failed = 0;
for (const c of checks) { console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}${c.detail ? `  (${c.detail})` : ''}`); if (!c.ok) failed++; }
console.log(`\nPhase 6 gate: ${checks.length - failed}/${checks.length} passed`);
process.exit(failed ? 1 : 0);
