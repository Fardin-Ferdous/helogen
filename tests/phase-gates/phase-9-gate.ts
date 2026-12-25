/**
 * Phase 9 gate: "Self-referral caught."
 * Needs PostgreSQL (DATABASE_URL in .env, or PG_TEST/PG_TEST_URL).
 * 1. Support tests pass on PostgreSQL, including every "GATE:" test: self-referral by same device, same card, same
 *    phone → blocked; shared network → a person decides; rewards held 30 days and paid exactly once with 8 engines;
 *    partners' commission held 30 days and their area scoped; tickets own-only and encrypted; PIN 3 tries.
 * 2. The database enforces the rules (encrypted, append-only messages; closed stays closed; one open chat; PIN hash
 *    only; referral once and never re-pointed; forward-only statuses; paid only after 30 days; evidence append-only).
 * 3. Reward and commission money moves only through the ledger storage code, which re-checks hold and signals.
 * 4. Self-referral checks: all four signals, automatic block, staff can never approve a strong signal, customers
 *    never learn which signal matched.
 * 5. The partner area is scoped: every partner page checks the user AND active partner status; partner queries
 *    return no client email, name, phone or id.
 * 6. Every support, invite and partner page/action checks the signed-in customer; every back-office support action
 *    checks staff and its permission; support text is sealed before storage; the PIN is hashed and tries reserved.
 * 7. Phase 8 gate (and through it 7 → 2) still passes.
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
const fnBody = (src: string, name: string) => { const i = src.indexOf(`async ${name}(`); return i < 0 ? '' : src.slice(i, src.indexOf('\n  }\n', i)); };

/* 1 */
if (!hasPg) checks.push({ name: 'support tests need PostgreSQL', ok: false, detail: 'start Docker and run start-dev.cmd once, so .env has DATABASE_URL' });
else {
  const t = run('tsx', ['--test', '--test-reporter=tap', 'test/support.test.ts'], join(root, 'packages/support'), pgEnv);
  const c = counts(t.stdout) ?? t.stderr.slice(0, 300);
  const gate = [...t.stdout.matchAll(/^ok \d+ - GATE: (.*)$/gm)].map((m) => m[1]!);
  const need = ['tickets — own only', 'tickets and chat — limits', 'support PIN', 'self-referral caught', 'rewards paid exactly once', 'invite rules', 'partners'];
  const missing = need.filter((n) => !gate.some((g) => g.startsWith(n)));
  checks.push({ name: 'support tests pass on PostgreSQL', ok: t.status === 0 && !/skipped [1-9]/.test(c), detail: c });
  checks.push({ name: 'self-referral caught (device, card, phone), held 30 days, paid once under load, partners, tickets, PIN', ok: t.status === 0 && missing.length === 0, detail: missing.length ? `missing: ${missing.join(', ')}` : `${gate.length}/${need.length} GATE tests passed` });
}

/* 2 */
const sql = read('db/migrations/0008_support.sql');
const rules: [string, RegExp][] = [
  ['messages and subjects stored sealed', /subject_sealed text NOT NULL CHECK \(subject_sealed ~ '\^k\[0-9\]\+:'[\s\S]*body_sealed text NOT NULL CHECK \(body_sealed ~ '\^k\[0-9\]\+:'/],
  ['messages append-only', /ticket_messages_append_only BEFORE UPDATE OR DELETE/],
  ['a closed ticket stays closed and takes no messages', /a closed ticket stays closed[\s\S]*a closed ticket takes no new messages/],
  ['one open chat per customer', /CREATE UNIQUE INDEX tickets_one_open_chat ON tickets \(user_id\) WHERE channel = 'chat' AND status <> 'closed'/],
  ['support PIN stored only as a scrypt hash', /pin_hash\s+text NOT NULL CHECK \(pin_hash LIKE 'scrypt\$%'\)/],
  ['every PIN check logged, append-only', /support_pin_checks_append_only/],
  ['one referrer per customer, never re-pointed', /referred_id\s+uuid NOT NULL UNIQUE[\s\S]*who invited whom cannot change/],
  ['nobody refers themselves', /CHECK \(referred_id <> referrer_id\)/],
  ['reward paid only after its 30-day hold', /release_at >= qualified_at \+ interval '30 days'[\s\S]*a reward is paid only after its 30-day hold/],
  ['reward terms fixed once held; forward-only status', /reward terms are fixed once held[\s\S]*referral status cannot go from/],
  ['self-referral evidence append-only, no raw data', /referral_signals_append_only/],
  ['commission per deal once, held 30 days, terms fixed', /deal_id\s+bigint PRIMARY KEY[\s\S]*commission terms cannot change[\s\S]*commission is paid only after its 30-day hold/],
  ['partner decisions need staff; status moves are fixed', /partner status cannot go from[\s\S]*a partner decision needs a staff member/],
];
const missingRules = rules.filter(([, re]) => !re.test(sql)).map(([n]) => n);
checks.push({ name: `database enforces the support and growth rules (${rules.length})`, ok: missingRules.length === 0, detail: missingRules.join(', ') || undefined });

/* 3 */
const code = [...walk(join(root, 'apps')), ...walk(join(root, 'packages')), ...walk(join(root, 'scripts'))].filter((f) => /\.(ts|tsx)$/.test(f) && !/[\\/]test[\\/]/.test(f));
const ledgerWriters = code.filter((f) => !f.endsWith(join('money', 'src', 'repo.ts')) && /(INSERT INTO|UPDATE|DELETE FROM)\s+(postings|journal_entries|ledger_balances|ledger_accounts)\b/i.test(readFileSync(f, 'utf8')));
const payWriters = code.filter((f) => !f.endsWith(join('money', 'src', 'repo.ts')) && /SET status = 'paid'/.test(readFileSync(f, 'utf8')));
const repo = read('packages/money/src/repo.ts');
const pay = fnBody(repo, 'payReferralReward'), payIb = fnBody(repo, 'payPartnerCommission');
const payOk = /status = 'held'/.test(pay) && /release_at <= now\(\)/.test(pay) && /NOT EXISTS \(SELECT 1 FROM referral_signals s WHERE s\.referral_id = referrals\.id AND s\.signal <> 'same_network'\)/.test(pay)
  && /status = 'held' AND release_at <= now\(\)/.test(payIb) && /pa\.status = 'active'/.test(payIb);
checks.push({ name: 'reward and commission money moves only through the ledger code (hold and signals re-checked there)', ok: ledgerWriters.length === 0 && payWriters.length === 0 && payOk, detail: [...ledgerWriters, ...payWriters].map((f) => relative(root, f)).join(', ') || undefined });

/* 4 */
const grepo = read('packages/support/src/growth-repo.ts');
const growth = read('packages/support/src/growth.ts');
const signals = ['same_device', 'same_payment', 'same_identity', 'same_network'].every((s) => new RegExp(`'${s}'`).test(fnBody(grepo, 'findSignals')))
  && /known_devices x JOIN known_devices y/.test(grepo) && /y\.payer_hash = x\.payer_hash/.test(grepo) && /y\.phone_hash = x\.phone_hash/.test(grepo) && /y\.ip = x\.ip/.test(grepo);
const autoBlock = /IN \('same_device', 'same_payment', 'same_identity'\)/.test(fnBody(grepo, 'blockSelfReferrals'));
const staffCannot = /if \(approve && before\.signals\.some\(\(s: Signal\) => s !== 'same_network'\)\) return false;/.test(growth);
const quiet = /status: r\.status === 'blocked' \|\| r\.status === 'cancelled' \? 'not_eligible'/.test(growth) && !/\.reason|signals/.test(read('apps/client-app/app/(app)/referral/page.tsx'));
checks.push({ name: 'self-referral: 4 signals, automatic block, staff cannot approve a strong signal, customer never told which', ok: signals && autoBlock && staffCannot && quiet });

/* 5 */
const pdir = 'apps/client-app/app/(app)/partner';
const ppages = walk(join(root, pdir)).filter((f) => f.endsWith('page.tsx'));
const pOpen = ppages.filter((f) => { const s = readFileSync(f, 'utf8'); return !/await requireUser\(\)/.test(s) || !/await partnerOrLeave\(user\.id\)/.test(s); }).map((f) => relative(root, f));
const pSql = fnBody(grepo, 'partnerClients') + fnBody(grepo, 'partnerCommissions') + fnBody(grepo, 'partnerSummary');
const leak = /\bemail\b|\bphone\b|first_name|last_name|SELECT[^;]*\brf\.referred_id\s*,|SELECT[^;]*\bclient_id\s*,/i.test(pSql.replace(/md5\(\$1 \|\| ':' \|\| (rf\.referred_id|client_id)\)/g, ''));
const guard = /await this\.requirePartner\(userId\)/.test(fnBody(growth, 'partnerClients')) && /await this\.requirePartner\(userId\)/.test(fnBody(growth, 'partnerCommissions')) && /await this\.requirePartner\(userId\)/.test(fnBody(growth, 'partnerSummary'));
checks.push({ name: `partner area scoped: ${ppages.length} pages check user + partner status; no client email, name, phone or id`, ok: ppages.length >= 3 && pOpen.length === 0 && !leak && guard, detail: pOpen.join(', ') || (leak ? 'partner query selects personal data' : undefined) });

/* 6 */
const cdirs = ['apps/client-app/app/(app)/support', 'apps/client-app/app/(app)/referral'];
const cpages = cdirs.flatMap((d) => walk(join(root, d))).filter((f) => f.endsWith('page.tsx'));
const cOpen = cpages.filter((f) => !/await requireUser\(\)/.test(readFileSync(f, 'utf8'))).map((f) => relative(root, f));
const actionFiles = ['apps/client-app/app/(app)/support/actions.ts', 'apps/client-app/app/(app)/referral/actions.ts'];
const badActions = actionFiles.flatMap((f) => [...read(f).matchAll(/export async function (\w+)\([^)]*\)[^{]*\{([\s\S]*?)\n\}/g)].filter((m) => !/= await requireUser\(\)/.test(m[2]!)).map((m) => m[1]!));
const staffActs = read('apps/admin-app/app/support-actions.ts');
const badStaff = [...staffActs.matchAll(/export async function (\w+)\([^)]*\)[^{]*\{([\s\S]*?)\n\}/g)].filter((m) => !/await requireStaff\('(support\.tickets|support\.pin|referrals\.review|partners\.manage)'\)/.test(m[2]!)).map((m) => m[1]!);
const apages = ['support/page.tsx', 'support/[id]/page.tsx', 'referrals/page.tsx', 'partners/page.tsx', 'copy-trading/page.tsx'].filter((p) => !/await requireStaff\('/.test(read(`apps/admin-app/app/(staff)/${p}`)));
const svc = read('packages/support/src/service.ts');
const sealed = /subjectSealed: this\.seal\(id, 'subject', subject\)/.test(svc) && /bodySealed: this\.seal\(id, 'message', body\)/.test(svc) && /support:\$\{ticketId\}:\$\{what\}/.test(svc);
const pin = /hashPassword\(String\(pin\)/.test(svc) && /reservePinAttempt\(userId, SUPPORT_LIMITS\.pinTries\)/.test(svc) && /logPinCheck/.test(svc) && /if \(!fresh\) return fail\('reauth'\)/.test(svc);
checks.push({ name: `every support/invite page (${cpages.length}) and action checks the customer; staff actions check permission; text sealed; PIN hashed`, ok: cOpen.length === 0 && !badActions.length && !badStaff.length && !apages.length && sealed && pin && cpages.length >= 5,
  detail: [...cOpen, ...badActions, ...badStaff, ...apages].join(', ') || undefined });

/* 7 */
const p8 = run('tsx', ['tests/phase-gates/phase-8-gate.ts'], root);
checks.push({ name: 'Phase 8 gate still passes', ok: p8.status === 0, detail: p8.stdout.match(/Phase 8 gate: .*/)?.[0] });

let failed = 0;
for (const c of checks) { console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}${c.detail ? `  (${c.detail})` : ''}`); if (!c.ok) failed++; }
console.log(`\nPhase 9 gate: ${checks.length - failed}/${checks.length} passed`);
process.exit(failed ? 1 : 0);
