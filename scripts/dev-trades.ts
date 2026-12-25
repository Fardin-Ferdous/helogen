// DEVELOPMENT ONLY: adds made-up closed trades to every active DEMO account that has none yet, so the
// Performance page has something to show before the trading server exists (Phase 12).
// Refuses to run in production; the database also refuses test trades on real accounts. Safe to run again.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { simulateDeals } from '../packages/insight/src/simulate.ts';

if (existsSync('.env')) process.loadEnvFile('.env');
if (process.env.NODE_ENV === 'production') { console.error('dev:trades is for development only.'); process.exit(1); }
const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is not set.'); process.exit(1); }
const require = createRequire(new URL('../apps/client-app/package.json', import.meta.url));
interface PgClient { connect(): Promise<void>; query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>; end(): Promise<void> }
const pg = require('pg') as { Client: new (o: { connectionString: string }) => PgClient };
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const accounts = (await client.query(`SELECT a.id, a.type_id, a.currency FROM trading_accounts a
     WHERE a.kind = 'demo' AND a.status = 'active' AND NOT EXISTS (SELECT 1 FROM trade_deals d WHERE d.trading_account_id = a.id)`)).rows;
  let total = 0;
  for (const a of accounts) {
    const deals = simulateDeals(String(a.id), String(a.type_id), Date.now());
    for (const d of deals) {
      const r = await client.query(`INSERT INTO trade_deals (trading_account_id, ticket, symbol, side, volume_centilots, digits, open_price_points, close_price_points,
          opened_at, closed_at, profit_minor, commission_minor, swap_minor, swap_saved_minor, currency, source)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'demo_sim') ON CONFLICT (trading_account_id, ticket) DO NOTHING RETURNING id`,
        [a.id, d.ticket, d.symbol, d.side, d.volumeCentilots, d.digits, String(d.openPricePoints), String(d.closePricePoints), d.openedAt, d.closedAt,
          String(d.profitMinor), String(d.commissionMinor), String(d.swapMinor), String(d.swapSavedMinor), String(a.currency).trim()]);
      total += r.rows.length;
    }
  }
  console.log(accounts.length ? `added ${total} test trades to ${accounts.length} demo account(s) (development only)` : 'no demo accounts without trades');
} finally { await client.end(); }
