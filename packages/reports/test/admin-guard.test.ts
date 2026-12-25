/**
 * Part D: every Admin CMS page, download route and server action checks the signed-in staff member's permission on
 * the server. Only the sign-in pieces, the overview, the approvals list (each request is checked when acted on) and
 * the health check may skip a named permission; they still need a signed-in staff member where they show anything.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { PERMISSIONS } from '../../staff/src/config.ts';

const ROOT = join(import.meta.dirname, '../../../apps/admin-app/app');
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? files(p) : [p]; });
const rel = (p: string) => relative(ROOT, p).replace(/\\/g, '/');
const NO_PERM_OK = new Set(['(staff)/page.tsx', '(staff)/approvals/page.tsx', 'api/health/route.ts', 'api/auth/login-options/route.ts', 'api/auth/login-verify/route.ts']);
const SIGNED_IN_ONLY = new Set(['(staff)/page.tsx', '(staff)/approvals/page.tsx', 'api/auth/enroll-options/route.ts', 'api/auth/enroll-verify/route.ts']);

test('every staff page and route names a real permission', () => {
  const all = files(ROOT).filter((p) => /(\(staff\)\/.*page\.tsx|api\/.*route\.ts)$/.test(rel(p)));
  assert.ok(all.length >= 50, `found ${all.length}`);
  for (const f of all) {
    const s = readFileSync(f, 'utf8'), name = rel(f);
    const perms = [...s.matchAll(/requireStaff\('([a-z._]+)'\)/g)].map((m) => m[1]!);
    for (const p of perms) assert.ok(p in PERMISSIONS, `${name}: unknown permission ${p}`);
    if (NO_PERM_OK.has(name) || SIGNED_IN_ONLY.has(name)) continue;
    assert.ok(perms.length, `${name} must call requireStaff('<permission>')`);
  }
});

test('every server action checks the permission before it does anything', () => {
  const actions = files(ROOT).filter((p) => /actions\.ts$/.test(p));
  assert.ok(actions.length >= 7);
  const signIn = new Set(['passwordSignInAction', 'devLinkAction', 'devSignInAction']);
  let n = 0;
  for (const f of actions) {
    const s = readFileSync(f, 'utf8');
    for (const part of s.split(/\nexport async function /).slice(1)) {
      const name = part.split('(')[0]!;
      const body = part.split('\nexport ')[0]!;
      n++;
      if (signIn.has(name)) continue;
      assert.match(body, /requireStaff\(|currentStaff\(/, `${rel(f)} ${name}`);
    }
  }
  assert.ok(n >= 40, `found ${n} actions`);
});
