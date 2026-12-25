/**
 * Phase 1 gate: "Every component passes automated accessibility checks in both themes."
 * 1. UI unit tests pass (markup, ARIA, six states, money formatting, languages)
 * 2. Browser audit passes in dark, light, right-to-left, Bangla, light-Bangla and phone width
 * 3. Design tokens pass contrast tests in both themes
 * 4. No component uses raw HTML injection or inline event strings
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const ui = join(process.cwd(), 'packages/ui');
// On Windows, tsx is installed as tsx.cmd, which needs a shell. Arguments are fixed strings here, never user input.
const run = (cmd: string, args: string[], cwd: string) =>
  spawnSync(cmd, args, { cwd, encoding: 'utf8', shell: process.platform === 'win32' });
const checks: { name: string; ok: boolean; detail?: string }[] = [];

const unit = run('tsx', ['--test', 'test/i18n.test.ts', 'test/components.test.tsx'], ui);
checks.push({ name: 'UI unit tests pass', ok: unit.status === 0, detail: unit.stdout.match(/# (pass|fail) \d+/g)?.join(', ') });

const tokens = run('tsx', ['--test', 'test/tokens.test.ts'], join(process.cwd(), 'packages/design-tokens'));
checks.push({ name: 'design tokens pass contrast in both themes', ok: tokens.status === 0 });

const build = run('tsx', ['gallery/build.ts'], ui);
const audit = build.status === 0 ? run('tsx', ['gallery/audit.ts'], ui) : build;
checks.push({ name: 'browser audit: 0 violations (dark, light, RTL, Bangla, phone)', ok: audit.status === 0, detail: audit.stdout.split('\n').filter((l) => l.includes('violation')).join(' ') });

const bad: string[] = [];
for (const f of readdirSync(join(ui, 'src/components'))) {
  const s = readFileSync(join(ui, 'src/components', f), 'utf8');
  if (/dangerouslySetInnerHTML|innerHTML\s*=|eval\(|new Function\(/.test(s)) bad.push(f);
}
checks.push({ name: 'no raw HTML injection in components', ok: bad.length === 0, detail: bad.join(', ') });

let failed = 0;
for (const c of checks) {
  console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}${c.detail ? `  (${c.detail})` : ''}`);
  if (!c.ok) failed++;
}
console.log(`\nPhase 1 gate: ${checks.length - failed}/${checks.length} passed`);
process.exit(failed ? 1 : 0);
