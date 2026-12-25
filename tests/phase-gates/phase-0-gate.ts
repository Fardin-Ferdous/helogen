/**
 * Phase 0 gate (roadmap v3):
 *   1. A planted secret is caught and blocks the build.
 *   2. A known-compromised / unpinned dependency is caught and blocks the build.
 *   3. The real repo is clean of both.
 *   4. Required security files exist.
 *   5. The kill switch cannot be engaged by one person.
 * Exit code 0 only if every check passes.
 */
import { mkdtempSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanDir } from '../../packages/security/src/secret-scan.ts';
import { checkRepo } from '../../packages/security/src/deps-policy.ts';
import { KillSwitches } from '../../packages/flags/src/index.ts';

type Check = { name: string; ok: boolean; detail?: string };
const checks: Check[] = [];
const add = (name: string, ok: boolean, detail?: string) => checks.push({ name, ok, detail });

// 1. Planted secret
{
  const d = mkdtempSync(join(tmpdir(), 'gate-secret-'));
  writeFileSync(join(d, 'config.ts'), `export const key = "${'AKIA' + 'Z3X9Q1W7E5R2T8Y4'}";\n`);
  const f = scanDir(d);
  add('planted AWS key is blocked', f.length === 1 && f[0]!.rule === 'aws-access-key');
}

// 2. Planted bad dependencies
{
  const d = mkdtempSync(join(tmpdir(), 'gate-deps-'));
  writeFileSync(join(d, 'package.json'), JSON.stringify({ dependencies: { 'ua-parser-js': '0.7.29', lodash: '^4.17.21' } }));
  const issues = checkRepo(d);
  add('known-compromised package is blocked', issues.some((i) => i.problem === 'known-compromised version'));
  add('unpinned version is blocked', issues.some((i) => i.dep === 'lodash'));
}

// 3. Real repo is clean
const root = process.cwd();
const secrets = scanDir(root);
add('repo has no secrets', secrets.length === 0, secrets.map((s) => `${s.file}:${s.line} ${s.rule}`).join(', '));
const deps = checkRepo(root);
add('repo dependencies follow policy', deps.length === 0, deps.map((d) => `${d.file} ${d.dep}@${d.spec}`).join(', '));

// 4. Required files
const required = [
  'CLAUDE.md', 'SECURITY.md', '.gitignore', '.env.example',
  'docs/02-threat-model.md', 'docs/03-data-map.md', 'docs/04-github-branch-protection.md',
  '.github/workflows/ci.yml', '.github/workflows/release.yml', '.github/CODEOWNERS', '.github/dependabot.yml',
  'infra/docker/docker-compose.yml', 'apps/client-app/Dockerfile', 'apps/admin-app/Dockerfile',
];
const missing = required.filter((f) => !existsSync(join(root, f)));
add('required security files exist', missing.length === 0, missing.join(', '));

// .env must be ignored
const gi = existsSync('.gitignore') ? readFileSync('.gitignore', 'utf8') : '';
add('.env files are git-ignored', /^\.env$/m.test(gi) && /^\.env\.\*$/m.test(gi));

// 5. Two-person kill switch
{
  const k = new KillSwitches();
  k.request({ key: 'pause_withdrawals', engage: true, requestedBy: 'a', reason: 'gate test of kill switch' });
  let selfApproveBlocked = false;
  try { k.approve('pause_withdrawals', 'a'); } catch { selfApproveBlocked = true; }
  k.approve('pause_withdrawals', 'b');
  add('kill switch needs two other people', selfApproveBlocked && !k.isEngaged('pause_withdrawals'));
}

let failed = 0;
for (const c of checks) {
  console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}${!c.ok && c.detail ? `  -> ${c.detail}` : ''}`);
  if (!c.ok) failed++;
}
console.log(`\nPhase 0 gate: ${checks.length - failed}/${checks.length} passed`);
process.exit(failed ? 1 : 0);
