// Payouts in the background (platform brief Step 11): every 2 seconds sends payouts the database queued for approved
// withdrawals, reads back the result of sent ones, and finishes any half-done step. Safe to run several at once
// (each payout has a fixed idempotency key; every status change is a conditional update).
// Only sandbox providers exist yet: they move no money and run only off the production site. In production this
// worker waits with no providers until real ones are added here (their keys come from the vault).
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { withRetry, FieldCipher, type Query } from '../packages/identity/src/index.ts';
import { CircuitBreaker } from '../packages/accounts/src/index.ts';
import { LedgerRepo } from '../packages/money/src/repo.ts';
import { PayoutService, SandboxPayoutProvider, sandboxPayoutSecret, PAYOUT_CHANNELS, type PayoutProvider } from '../packages/money/src/payout.ts';

if (existsSync('.env')) process.loadEnvFile('.env');
const url = process.env.DATABASE_URL;
const keys = process.env.FIELD_KEYS;
if (!url || !keys) { console.log('payout worker is off (needs DATABASE_URL and FIELD_KEYS)'); process.exit(0); }
const production = process.env.NODE_ENV === 'production';
const require = createRequire(new URL('../apps/client-app/package.json', import.meta.url));
const pg = require('pg') as { Pool: new (o: { connectionString: string; max: number }) => { query(s: string, p?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> } };
const pool = new pg.Pool({ connectionString: url, max: 3 });
const q: Query = withRetry(async (s, p) => (await pool.query(s, p as unknown[])).rows, { tries: 12 });
const ring = Object.fromEntries(keys.split(',').map((p) => p.trim().split(':') as [string, string]));
const cipher = new FieldCipher(ring, process.env.FIELD_KEY_ID ?? Object.keys(ring)[0]!);

const providers: PayoutProvider[] = production ? [] : PAYOUT_CHANNELS.map((ch) => new SandboxPayoutProvider(ch, { secret: sandboxPayoutSecret(keys), settleMs: 10_000 }));
const payouts = new PayoutService({
  query: q, ledger: new LedgerRepo(q), providers, production,
  breaker: new CircuitBreaker({ threshold: 3, cooldownMs: 30_000, timeoutMs: 8_000 }),
  unseal(sealed, userId) { try { return cipher.decrypt(sealed, `wd-dest:${userId}`); } catch { return null; } },
});

console.log(`payout worker running (${providers.length ? providers.map((p) => p.id).join(', ') : 'no providers connected: payouts wait'})`);
for (;;) {
  try {
    const r = await payouts.run();
    const c = await payouts.check();
    const fixed = await payouts.repair();
    if (r.sent || r.held || r.failed || c.completed || c.failed || fixed) console.log(`payouts: ${r.sent} sent, ${c.completed} paid, ${r.failed + c.failed} failed, ${r.held} held${fixed ? `, ${fixed} finished` : ''}`);
  } catch (e) { console.error('payout worker error:', (e as Error).message); }
  await new Promise((res) => setTimeout(res, 2_000));
}
