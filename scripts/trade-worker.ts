// Helogen trade engine as a background process: every second it checks every account with open trades and closes
// trades whose stop loss or take profit was hit, and stops out accounts whose margin level fell below the limit.
// The terminal page also runs this check for its own account, so trades are safe even if this worker is down.
// Safe to run several at once: every close uses a fixed key (sys:sl:<id>, sys:tp:<id>, sys:stop_out:<id>).
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { withRetry, FieldCipher, type Query } from '../packages/identity/src/index.ts';
import { IntegrationStore } from '../packages/config/src/integrations.ts';
import { LedgerRepo } from '../packages/money/src/repo.ts';
import { AccountTypeCatalog, CircuitBreaker } from '../packages/accounts/src/index.ts';
import { MarketConfigService, MarketFeed, BarStore, runtimePriceProviders, DemoProvider, decimalToPoints, type PriceProvider } from '../packages/market/src/index.ts';
import { TradingService, TradingRepo, PricingBook, SpecBook, SessionBook, SwapBook, RoutingBook, LpDispatcher, SandboxLiquidityProvider, BridgeDispatcher, SandboxBridge, pointsText, type LiquidityProvider, type TradeAccount, type SymbolInfo, type LiveQuote, type Category } from '../packages/trading/src/index.ts';

if (existsSync('.env')) process.loadEnvFile('.env');
const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is not set.'); process.exit(1); }
const production = process.env.NODE_ENV === 'production';
const require = createRequire(new URL('../apps/client-app/package.json', import.meta.url));
const pg = require('pg') as { Pool: new (o: { connectionString: string; max: number }) => { query(s: string, p?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> } };
const pool = new pg.Pool({ connectionString: url, max: 4 });
const q: Query = withRetry(async (s, p) => (await pool.query(s, p as unknown[])).rows, { tries: 12 });

// Price sources, with keys and addresses from the Admin portal's API integrations page (or the environment), read at
// run time: a TraderMade key an admin adds is used within seconds. Without FIELD_KEYS only the environment is used.
const ring = process.env.FIELD_KEYS ? Object.fromEntries(process.env.FIELD_KEYS.split(',').map((p) => p.trim().split(':') as [string, string])) : null;
const integrations = new IntegrationStore({
  query: ring ? q : null,
  cipher: ring ? new FieldCipher(ring, process.env.FIELD_KEY_ID ?? Object.keys(ring)[0]!) : { encrypt: () => { throw new Error('no key ring'); }, decrypt: () => { throw new Error('no key ring'); } },
  onError: (m) => console.warn(`[integrations] ${m}`),
});
const providers: PriceProvider[] = [...runtimePriceProviders(integrations, { traderMadeMinGapMs: Math.max(250, Number(process.env.TRADERMADE_MIN_GAP_MS) || 1_000) }), new DemoProvider({ mode: () => 'ok', slowMs: 5_000 })];
const config = new MarketConfigService({ query: q, providers: providers.map((p) => p.id) });
const feed = new MarketFeed({ config, providers, production, minIntervalMs: 1_000 });

// Contract specs per symbol (Step 3): contract size, lot limits, highest leverage.
const specs = new SpecBook(q);
// Trading hours and holidays (Step 4): no stop loss, take profit or stop out while a market is closed.
const sessions = new SessionBook(q);
// Swap at the 22:00 UTC rollover (Step 5): rates and swap-free rows from the Admin CMS.
const swaps = new SwapBook(q);
const svc = new TradingService({
  repo: new TradingRepo(q),
  ledger: new LedgerRepo(q),
  prices: {
    async tradeCheck(symbol, intent) {
      const r = await feed.tradeCheck(symbol, intent);
      return r.ok ? { ok: true, bidPoints: r.bidPoints, askPoints: r.askPoints, digits: r.digits, ts: r.ts } : { ok: false, reason: r.reason, message: r.message };
    },
    async symbols(): Promise<SymbolInfo[]> {
      const st = await config.state();
      return specs.attach(st.symbols.filter((s) => s.enabled).map((s) => ({ symbol: s.symbol, name: s.name, category: s.category as Category, digits: s.digits, trade: s.tradeMode })));
    },
    async quotes() {
      const out = new Map<string, LiveQuote>();
      for (const v of (await feed.snapshot()).quotes) {
        const bid = decimalToPoints(v.bid, v.digits, 'down');
        const ask = decimalToPoints(v.ask, v.digits, 'up');
        if (bid !== null && ask !== null) out.set(v.symbol, { bidPoints: bid, askPoints: ask, stale: v.stale, ts: v.ts });
      }
      return out;
    },
  },
  // The worker never opens trades; closes do not need this.
  async realAllowed() { return 'off'; },
  sessions,
  swaps,
  // A-book / B-book (Step 9): pending orders filled here follow the same rules as the terminal.
  routing: new RoutingBook(q),
});

// Stop-out and margin-call levels come from the account types in the database (Admin CMS → Account types).
const types = new AccountTypeCatalog(q);
// Pricing groups and each customer's own terms (Step 2).
const pricing = new PricingBook(q);

async function accountFor(id: string): Promise<TradeAccount | null> {
  const r = (await q(`SELECT id, user_id, number, kind, currency, leverage, status, type_id FROM trading_accounts WHERE id = $1`, [id]))[0];
  if (!r) return null;
  const t = (await types.fresh()).find(String(r.type_id));
  if (!t) return null;
  return { id: String(r.id), userId: String(r.user_id), number: String(r.number), kind: r.kind as 'real' | 'demo', currency: String(r.currency), leverage: Number(r.leverage), status: r.status as 'active' | 'archived', stopOutPercent: t.stopOutPercent, marginCallPercent: t.marginCallPercent, cent: Boolean(t.cent),
    // Same spread and commission as the terminal, so a stop loss closes at the price the customer sees.
    spreadPercent: t.spreadPercent, commissionPerLotMinor: t.commissionPerLotCents, pricing: await pricing.termsOf(String(r.user_id)), swapFree: await swaps.isSwapFree(String(r.user_id), String(r.type_id)) };
}

// LP orders for A-book trades (Step 9). Only the sandbox LP exists yet: it sends nothing anywhere and fills at our own
// price, so it runs only off the production site. In production A-book orders wait (staff see them on the Routing page)
// until a real LP adapter is added here.
let lp: LpDispatcher | null = null;
if (!production) {
  const sandbox: LiquidityProvider = new SandboxLiquidityProvider({
    async price(symbol, side) {
      const r = await feed.tradeCheck(symbol, 'open');
      return r.ok ? pointsText(side === 'buy' ? r.askPoints : r.bidPoints, r.digits) : null;
    },
  });
  lp = new LpDispatcher({ query: q, provider: sandbox, production, breaker: new CircuitBreaker({ threshold: 3, cooldownMs: 30_000, timeoutMs: 5_000 }) });
}

// MetaTrader 4/5 bridge (Step 10). Only the sandbox server exists yet (keeps logins and balances in memory, talks to
// nothing), so it runs only off the production site. In production MT4/MT5 jobs wait (staff see them on the Bridge
// page) until a real bridge adapter is added here. The trading password sealed by the accounts module is opened
// only to hand it to the server, then removed from the outbox.
let bridge: BridgeDispatcher | null = null;
if (!production) {
  const keys: Record<string, string> = {};
  for (const part of (process.env.FIELD_KEYS ?? '').split(',').filter(Boolean)) {
    const [kid, k] = part.trim().split(':');
    if (kid && k) keys[kid] = k;
  }
  const cipher = Object.keys(keys).length ? new FieldCipher(keys, process.env.FIELD_KEY_ID || 'k1') : null;
  const server = new SandboxBridge();
  await server.restore(q);
  bridge = new BridgeDispatcher({
    query: q, bridge: server, production, breaker: new CircuitBreaker({ threshold: 3, cooldownMs: 30_000, timeoutMs: 5_000 }),
    unseal(sealed, accountId) { try { return cipher ? cipher.decrypt(sealed, `trading:${accountId}`) : null; } catch { return null; } },
  });
}

// Chart history (migration 0051): the customer bid bars of every shown symbol, sampled from the live feed every
// BAR_SAMPLE_MS (default 2 s; raise it if a paid feed plan counts requests) and saved every 15 s; kept 14 days.
// Display only. A failure here never stops the trade engine.
const barStore = new BarStore(q);
const sampleMs = Math.max(1_000, Number(process.env.BAR_SAMPLE_MS) || 2_000);
let sampledAt = 0, savedAt = 0, prunedAt = 0;
async function recordBars(now: number) {
  if (now - sampledAt >= sampleMs) { sampledAt = now; await feed.snapshot(); }
  if (now - savedAt >= 15_000) { savedAt = now; await barStore.record(await feed.allCandles(now - 3 * 60_000)); }
  if (now - prunedAt >= 3_600_000) { prunedAt = now; const n = await barStore.prune(14); if (n) console.log(`chart history: removed ${n} bar(s) older than 14 days`); }
}

console.log(`trade engine running (stop loss, take profit, stop out every 1 s; chart bars every ${sampleMs / 1000} s${lp ? '; sandbox LP orders' : ''}${bridge ? '; sandbox MetaTrader bridge' : ''})`);
for (;;) {
  try { await recordBars(Date.now()); } catch (e) { console.error('chart history error:', (e as Error).message); }
  try {
    const r = await svc.sweep(accountFor);
    if (r.closed) console.log(`closed ${r.closed} trade(s)`);
  } catch (e) { console.error('trade engine error:', (e as Error).message); }
  if (lp) {
    try {
      const o = await lp.run();
      if (o.filled || o.rejected || o.failed) console.log(`LP orders: ${o.filled} filled, ${o.rejected} rejected, ${o.failed} failed`);
    } catch (e) { console.error('LP orders error:', (e as Error).message); }
  }
  if (bridge) {
    try {
      await bridge.intake();
      const b = await bridge.run();
      if (b.done || b.failed) console.log(`MetaTrader bridge: ${b.done} sent, ${b.failed} refused`);
    } catch (e) { console.error('MetaTrader bridge error:', (e as Error).message); }
  }
  await new Promise((res) => setTimeout(res, 1_000));
}
