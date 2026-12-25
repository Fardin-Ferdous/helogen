// DEVELOPMENT ONLY: a small test team for the back office. Sign in on http://localhost:3100/login with the email and
// its TEST password: the part of the email before @ (admin1, finance1, ...). Owner's choice, 2026-12-12. Development
// only; production staff use security keys. One account per role (owner, 2026-12-13): only an admin approves, so the
// old second test accounts (admin2, finance2, compliance2) are switched off here (kept, never deleted: the audit log
// points at them).
// Refuses to run in production. Safe to run again (existing people are kept).
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { hashPassword, verifyPassword } from '../packages/identity/src/password.ts';

/** Test password for a test staff member: the part of the email before @ (development only, never a real password). */
export const devStaffPassword = (email: string) => email.split('@')[0]!;

if (existsSync('.env')) process.loadEnvFile('.env');
if (process.env.NODE_ENV === 'production') { console.error('dev:staff is for development only.'); process.exit(1); }
const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is not set.'); process.exit(1); }
const TEAM = [
  ['admin1@helogen.local', 'Test Admin', '{admin}'],
  ['finance1@helogen.local', 'Test Finance', '{finance}'],
  ['compliance1@helogen.local', 'Test Compliance', '{compliance}'],
  ['support1@helogen.local', 'Test Support', '{support}'],
] as const;
const RETIRED = ['admin2@helogen.local', 'finance2@helogen.local', 'compliance2@helogen.local'] as const;
const require = createRequire(new URL('../apps/client-app/package.json', import.meta.url));
interface PgClient { connect(): Promise<void>; query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>; end(): Promise<void> }
const pg = require('pg') as { Client: new (o: { connectionString: string }) => PgClient };
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  let added = 0;
  for (const [email, name, roles] of TEAM) {
    const r = await client.query(`INSERT INTO staff_users (email, name, roles, status) VALUES ($1, $2, $3::text[], 'active') ON CONFLICT (email) DO NOTHING RETURNING id`, [email, name, roles]);
    if (r.rows[0]) { added++; await client.query(`INSERT INTO audit_log (action, target, details) VALUES ('staff.created', $1, '{"by":"dev-staff (development only)"}'::jsonb)`, [String(r.rows[0].id)]); }
  }
  // Test password for test staff (only @helogen.local) that have none or an older test password (the hash only is stored).
  const test = await client.query(`SELECT id, email, password_hash FROM staff_users WHERE email LIKE '%@helogen.local'`, []);
  let set = 0;
  for (const r of test.rows) {
    const h = r.password_hash === null ? null : String(r.password_hash);
    const pw = devStaffPassword(String(r.email));
    if (h && (await verifyPassword(pw, h)).ok) continue;
    await client.query(`UPDATE staff_users SET password_hash = $2, password_set_at = now() WHERE id = $1`, [String(r.id), await hashPassword(pw)]);
    set++;
  }
  if (set) console.log(`test password set for ${set} test staff (development only)`);
  const off = await client.query(`UPDATE staff_users SET status = 'disabled' WHERE email = ANY ($1::text[]) AND status <> 'disabled' RETURNING id`, [RETIRED]);
  for (const r of off.rows) await client.query(`INSERT INTO audit_log (action, target, details) VALUES ('staff.disabled', $1, '{"by":"dev-staff (development only): one account per role"}'::jsonb)`, [String(r.id)]);
  if (off.rows.length) console.log(`switched off ${off.rows.length} old second test account(s): one account per role (development only)`);
  console.log(added ? `added ${added} test staff (development only): ${TEAM.map((t) => t[0]).join(', ')}` : 'test staff already there');
} finally { await client.end(); }
