// Creates a staff member (first admin, or in an emergency) and prints their one-time key-registration link.
// Run on a trusted machine with database access:
//   npm run staff:create -- --email anna@company.com --name "Anna Rahman" --roles admin
// Roles: support, compliance, finance, admin (comma separated). Recorded in the audit log as "command-line".
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { StaffRepo } from '../packages/staff/src/repo.ts';
import { StaffService } from '../packages/staff/src/service.ts';
import type { Role } from '../packages/staff/src/config.ts';

if (existsSync('.env')) process.loadEnvFile('.env');
const arg = (k: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] ?? '' : ''; };
const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is not set. Run start-dev.cmd once first.'); process.exit(1); }
const origin = process.env.ADMIN_ORIGIN || 'http://localhost:3100';

const require = createRequire(new URL('../apps/client-app/package.json', import.meta.url));
interface PgClient { connect(): Promise<void>; query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>; end(): Promise<void> }
const pg = require('pg') as { Client: new (o: { connectionString: string }) => PgClient };
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const repo = new StaffRepo(async (sql, params) => (await client.query(sql, params as unknown[])).rows);
  const u = new URL(origin);
  const svc = new StaffService({ repo, rp: { id: u.hostname, origin: u.origin, name: 'Helogen Admin CMS' }, hardwareOnly: true, devLogin: false,
    money: { approveWithdrawal: async () => ({ ok: false }), rejectWithdrawal: async () => ({ ok: false }), adjust: async () => 'not_found' } });
  const r = await svc.createFromCli({ email: arg('email'), name: arg('name'), roles: arg('roles').split(',').map((s) => s.trim()) as Role[] });
  if (r === 'invalid') { console.error('Give --email, --name and --roles (support, compliance, finance, admin).'); process.exitCode = 1; }
  else if (r === 'exists') { console.error('A staff member with this email already exists.'); process.exitCode = 1; }
  else console.log(`Created ${r.staff.name} (${r.staff.roles.join(', ')}).\nSend them this one-time link (24 hours) to register their security key:\n${origin}/enroll/${r.enrollToken}`);
} finally { await client.end(); }
