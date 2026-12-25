// The copy-trading engine as a background process (Phase 8): copies new deals into investments, applies investor
// stop-losses, settles weekly fees. Safe to run several at once (every step locks its investment).
// DEVELOPMENT ONLY extra: plays a trading server for the test provider (one new test trade every 30 seconds).
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { randomInt } from 'node:crypto';
import { withRetry, type Query } from '../packages/identity/src/index.ts';
import { LedgerRepo } from '../packages/money/src/repo.ts';
import { SocialRepo } from '../packages/social/src/repo.ts';
import { SocialService } from '../packages/social/src/service.ts';

if (existsSync('.env')) process.loadEnvFile('.env');
const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is not set.'); process.exit(1); }
const dev = process.env.NODE_ENV !== 'production';
const require = createRequire(new URL('../apps/client-app/package.json', import.meta.url));
const pg = require('pg') as { Pool: new (o: { connectionString: string; max: number }) => { query(s: string, p?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> } };
const pool = new pg.Pool({ connectionString: url, max: 4 });
const q: Query = withRetry(async (s, p) => (await pool.query(s, p as unknown[])).rows, { tries: 12 });

// Emergency switches straight from the database; if they cannot be read, count as paused (fail safe).
const paused = async (key: string) => {
  try { return (await q(`SELECT 1 AS x FROM kill_switches WHERE key = $1 AND engaged AND engaged_until > now()`, [key])).length === 1; } catch { return true; }
};
const svc = new SocialService({ repo: new SocialRepo(q), ledger: new LedgerRepo(q), paused });

/** Development test prices that look like each market (gold near 2,650, not 1.08) and agree with the result:
 *  a winning buy closes higher, a winning sell closes lower. Prices are whole points with the market's digits. */
const TEST_MARKETS = { EURUSD: { digits: 5, mid: 108_450, move: [20, 300] }, GBPUSD: { digits: 5, mid: 127_120, move: [20, 350] }, XAUUSD: { digits: 2, mid: 265_040, move: [50, 1_500] } } as const;
function testPrices(symbol: keyof typeof TEST_MARKETS, side: 'buy' | 'sell', win: boolean): { digits: number; open: number; close: number } {
  const m = TEST_MARKETS[symbol];
  const open = m.mid + randomInt(-Math.floor(m.mid / 100), Math.floor(m.mid / 100));
  const step = randomInt(m.move[0], m.move[1]);
  const up = (side === 'buy') === win;
  return { digits: m.digits, open, close: up ? open + step : open - step };
}

let lastTrade = 0;
async function testTrade() {
  if (!dev || Date.now() - lastTrade < 30_000) return;
  lastTrade = Date.now();
  const rows = await q(`SELECT s.trading_account_id FROM strategies s JOIN users u ON u.id = s.user_id
    WHERE s.status = 'active' AND u.email = 'provider.test@example.com' AND EXISTS (SELECT 1 FROM system_flags WHERE key = 'test_trades' AND value = 'on')`, []);
  for (const r of rows) {
    const win = randomInt(0, 100) < 55;
    const now = Date.now();
    const symbol = (['EURUSD', 'GBPUSD', 'XAUUSD'] as const)[randomInt(0, 3)]!;
    const side = randomInt(0, 2) === 0 ? 'buy' : 'sell';
    const px = testPrices(symbol, side, win);
    await q(`INSERT INTO trade_deals (trading_account_id, ticket, symbol, side, volume_centilots, digits, open_price_points, close_price_points, opened_at, closed_at, profit_minor, commission_minor, swap_minor, currency, source)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 0, 0, 'USD', 'test_server')`,
      [r.trading_account_id, now, symbol, side, randomInt(50, 300), px.digits, String(px.open), String(px.close), new Date(now - 20_000), new Date(now), String((win ? 1 : -1) * randomInt(2_000, 15_000))]);
  }
}

console.log(`copy engine running${dev ? ' (development: test trades every 30 s)' : ''}`);
for (;;) {
  try {
    await testTrade();
    const r = await svc.runEngine();
    if (r.copied || r.stopped || r.settled) console.log(`copied ${r.copied}, stopped ${r.stopped}, fees settled ${r.settled}`);
  } catch (e) { console.error('engine error:', (e as Error).message); }
  await new Promise((res) => setTimeout(res, 5_000));
}
