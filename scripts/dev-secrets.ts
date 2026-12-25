// Creates a local-only .env with strong random passwords for docker-compose.
// Never use these values outside your own machine.
//   tsx scripts/dev-secrets.ts          → new .env (refuses if one exists)
//   tsx scripts/dev-secrets.ts --fill   → keeps the existing .env and only adds keys it is missing
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const r = (n = 32) => randomBytes(n).toString('base64url');
/** Keys that are generated per machine (everything else comes from .env.example as-is). */
const generated: Record<string, () => string> = {
  SESSION_SECRET: () => r(48),
  FIELD_KEYS: () => `k1:${randomBytes(32).toString('base64')}`,
};

if (process.argv.includes('--fill')) {
  if (!existsSync('.env')) { console.error('No .env yet. Run without --fill first.'); process.exit(1); }
  let current = readFileSync('.env', 'utf8');
  const added: string[] = [];
  for (const [k, make] of Object.entries(generated)) {
    if (new RegExp(`^${k}=\\S`, 'm').test(current)) continue; // already has a value: keep it
    const empty = new RegExp(`^${k}=\\s*$`, 'm');
    // Fill an empty "KEY=" line in place, or add the key at the end.
    current = empty.test(current) ? current.replace(empty, `${k}=${make()}`) : `${current}${current.endsWith('\n') ? '' : '\n'}${k}=${make()}\n`;
    added.push(k);
  }
  if (added.length) writeFileSync('.env', current, { mode: 0o600 });
  console.log(added.length ? `added to .env: ${added.join(', ')}` : '.env already has every generated key');
  process.exit(0);
}

if (existsSync('.env')) {
  console.error('.env already exists; delete it first if you want new local secrets (or use --fill).');
  process.exit(1);
}
const pg = r(24);
const rd = r(24);
let env = readFileSync('.env.example', 'utf8')
  .replace(/^POSTGRES_PASSWORD=.*$/m, `POSTGRES_PASSWORD=${pg}`)
  .replace(/^REDIS_PASSWORD=.*$/m, `REDIS_PASSWORD=${rd}`)
  .replace(/^DATABASE_URL=.*$/m, `DATABASE_URL=postgres://helogen_app:${pg}@127.0.0.1:5432/helogen`)
  .replace(/^REDIS_URL=.*$/m, `REDIS_URL=redis://:${rd}@127.0.0.1:6379/0`);
for (const [k, make] of Object.entries(generated)) env = env.replace(new RegExp(`^${k}=.*$`, 'm'), `${k}=${make()}`);
writeFileSync('.env', env, { mode: 0o600 });
console.log('wrote .env (local only, permissions 600)');
