// DEVELOPMENT ONLY: a test strategy provider for copy trading (Phase 8), so investors can try copying.
//   provider.test@example.com / "quiet river under paper moon" — real account funded with 10,000 test USD,
//   strategy "Helogen Steady FX" (20 % fee) with 60 days of test trades.
// Turns on the development flag that lets test trades sit on real accounts (the database refuses them otherwise).
// Refuses to run in production. Safe to run again.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { randomBytes, randomInt } from 'node:crypto';
import { hashPassword, withRetry, type Query } from '../packages/identity/src/index.ts';
import { LedgerRepo } from '../packages/money/src/repo.ts';

if (existsSync('.env')) process.loadEnvFile('.env');
if (process.env.NODE_ENV === 'production') { console.error('dev:social is for development only.'); process.exit(1); }
const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is not set.'); process.exit(1); }
const require = createRequire(new URL('../apps/client-app/package.json', import.meta.url));
const pg = require('pg') as { Pool: new (o: { connectionString: string; max: number }) => { query(s: string, p?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>; end(): Promise<void> } };
const pool = new pg.Pool({ connectionString: url, max: 2 });
const q: Query = withRetry(async (s, p) => (await pool.query(s, p as unknown[])).rows);
export const DEV_PROVIDER = 'provider.test@example.com';

try {
  await q(`INSERT INTO system_flags (key, value) VALUES ('test_trades', 'on') ON CONFLICT (key) DO UPDATE SET value = 'on'`, []);
  let u = (await q(`SELECT id FROM users WHERE email = $1`, [DEV_PROVIDER]))[0];
  if (!u) {
    u = (await q(`INSERT INTO users (email, country, password_hash, terms_accepted_at, email_verified_at) VALUES ($1, 'BD', $2, now(), now()) RETURNING id`,
      [DEV_PROVIDER, await hashPassword('quiet river under paper moon')]))[0]!;
  }
  const userId = String(u.id);
  if ((await q(`SELECT 1 AS x FROM strategies WHERE user_id = $1`, [userId])).length) { console.log('test strategy already there'); }
  else {
    const acct = String((await q(`INSERT INTO trading_accounts (user_id, number, kind, type_id, platform, currency, leverage, trading_password_hash, server)
      VALUES ($1, $2, 'real', 'pro', 'mt5', 'USD', 500, $3, 'Helogen-Real') RETURNING id`, [userId, String(randomInt(10_000_000, 49_999_999)), await hashPassword(randomBytes(12).toString('hex'))]))[0]!.id);
    const ledger = new LedgerRepo(q);
    await ledger.ensureClearing('demo', 'USD');
    const tradingLedger = await ledger.ensureTrading(userId, acct, 'USD');
    const d = await ledger.createDeposit({ userId, accountId: tradingLedger, amountMinor: 1_000_000n, currency: 'USD', provider: 'demo', method: 'demo_bank', idempotencyKey: `devsocial:${acct}` });
    if (typeof d === 'object') { const ref = `devsocial_${d.id}`; await ledger.depositPending(d.id, ref); await ledger.confirmDeposit(d.id, { amountMinor: 1_000_000n, currency: 'USD', providerRef: ref, route: 'test' }); }
    await q(`INSERT INTO strategies (user_id, trading_account_id, name, description, commission_bp, min_investment_minor, currency)
      VALUES ($1, $2, 'Helogen Steady FX', 'Test strategy for development: steady trend following on major currency pairs.', 2000, 5000, 'USD')`, [userId, acct]);
    // 60 days of history (opened in the past, so it is never copied — it only feeds the track record and risk score).
    const now = Date.now();
    for (let i = 0; i < 90; i++) {
      const open = now - randomInt(1, 60) * 86_400_000 - randomInt(0, 86_400_000);
      const win = randomInt(0, 100) < 56;
      await q(`INSERT INTO trade_deals (trading_account_id, ticket, symbol, side, volume_centilots, digits, open_price_points, close_price_points, opened_at, closed_at, profit_minor, commission_minor, swap_minor, currency, source)
        VALUES ($1, $2, 'EURUSD', $3, $4, 5, 108000, 108100, $5, $6, $7, 0, 0, 'USD', 'test_server')`,
        [acct, 1_000_000 + i, win ? 'buy' : 'sell', randomInt(10, 200), new Date(open), new Date(open + randomInt(600_000, 36_000_000)), String((win ? 1 : -1) * randomInt(1_000, 15_000))]);
    }
    console.log('added test strategy "Helogen Steady FX" by provider.test@example.com (development only)');
  }
} finally { await pool.end(); }
