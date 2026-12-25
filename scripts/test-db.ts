// Development only: runs the whole test suite WITH the database tests. Plain `npm test` skips every test that needs
// PostgreSQL unless PG_TEST_URL is set, which is easy to forget (about 150 tests). This reads DATABASE_URL from the
// local .env, points PG_TEST_URL at the same server's "postgres" database (each test file makes its own throw-away
// database there and drops it at the end) and runs `npm test`. Nothing is printed about the URL.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

if (process.env.NODE_ENV === 'production') { console.error('test:db is for development only.'); process.exit(1); }
if (!process.env.PG_TEST_URL) {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const url = process.env.DATABASE_URL;
  if (!url) { console.error('DATABASE_URL is not set (.env). Run start-dev.cmd once first.'); process.exit(1); }
  const u = new URL(url);
  if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(u.hostname)) { console.error('test:db only runs against a database on this PC.'); process.exit(1); }
  u.pathname = '/postgres';
  process.env.PG_TEST_URL = u.toString();
}
const r = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['test'], { stdio: 'inherit', shell: process.platform === 'win32', env: process.env });
process.exit(r.status ?? 1);
