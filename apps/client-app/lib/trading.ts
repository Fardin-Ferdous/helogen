// Helogen web terminal (Phase 10 step 6): the one TradingService for this server process.
// Prices come only from the live market feed on the server (MarketFeed.tradeCheck for every order).
import { TradingService, TradingRepo, RoutingBook, houseMaxCentilots, PricingBook, SpecBook, SessionBook, SwapBook, type TradeAccount, type SymbolInfo, type LiveQuote, type Category } from '@helogen/trading';
import { LedgerRepo } from '@helogen/money';
import { decimalToPoints } from '@helogen/market';
import { RateLimiter } from '@helogen/identity';
import { deps } from './deps';
import { market } from './market';
import { controls } from './controls';
import { kyc } from './kyc';
import { accounts } from './accounts';
import type { AccountType, Actor } from '@helogen/accounts';

const ORDER_LIMIT = { name: 'trade-order', max: 60, windowMs: 60_000 } as const;
const HOUSE_MAX_CENTILOTS = houseMaxCentilots(process.env.HELOGEN_HOUSE_MAX_LOTS); // the Exposure page reads the same
const g = globalThis as typeof globalThis & { __helogenTrading9?: Promise<TradingService | null>; __helogenPricing1?: Promise<PricingBook>; __helogenSwaps1?: Promise<SwapBook>; __helogenSessions1?: Promise<SessionBook> };

/** Trading hours and holidays (Step 4), re-read every 15 seconds. One book for orders and for the terminal's hours. */
export function sessionBook(): Promise<SessionBook> {
  return (g.__helogenSessions1 ??= deps().then((d) => new SessionBook(d.query ?? undefined)));
}

/** Pricing groups and each customer's own terms (Step 2), re-read every 15 seconds. */
/** Swap rates and swap-free rows (Step 5), re-read every 15 seconds. */
function swaps(): Promise<SwapBook> {
  return (g.__helogenSwaps1 ??= deps().then((d) => new SwapBook(d.query ?? undefined)));
}
function pricing(): Promise<PricingBook> {
  return (g.__helogenPricing1 ??= deps().then((d) => new PricingBook(d.query ?? undefined)));
}

/** Real-account trading: flag `trading.real` (ON since 2026-12-08) unless HELOGEN_REAL_TRADING=off, AND the NID approved. */
export function realTradingOn(userId: string): boolean {
  if (process.env.HELOGEN_REAL_TRADING === 'off') return false;
  return controls().flags.isOn('trading.real', { subjectId: userId }) || process.env.HELOGEN_REAL_TRADING === 'on';
}

export function trading(): Promise<TradingService | null> {
  return (g.__helogenTrading9 ??= (async () => {
    const d = await deps();
    if (!d.query) return null; // trading needs PostgreSQL (no memory mode for money)
    const q = d.query;
    const m = await market();
    const limiter = new RateLimiter(d.store);
    // Contract specs per symbol (Step 3), re-read every 15 seconds.
    const specs = new SpecBook(q);
    // Trading hours and holidays (Step 4), re-read every 15 seconds. Flag trading.sessions off = always open.
    const sessions = await sessionBook();
    const routing = new RoutingBook(q);
    const symbols = async (): Promise<SymbolInfo[]> => {
      const st = await m.config.state();
      return specs.attach(st.symbols.filter((s) => s.enabled).map((s) => ({ symbol: s.symbol, name: s.name, category: s.category as Category, digits: s.digits, trade: s.tradeMode })));
    };
    return new TradingService({
      repo: new TradingRepo(q),
      ledger: new LedgerRepo(q),
      prices: {
        async tradeCheck(symbol, intent) {
          const r = await m.feed.tradeCheck(symbol, intent);
          return r.ok ? { ok: true, bidPoints: r.bidPoints, askPoints: r.askPoints, digits: r.digits, ts: r.ts } : { ok: false, reason: r.reason, message: r.message };
        },
        symbols,
        async quotes() {
          const snap = await m.feed.snapshot();
          const out = new Map<string, LiveQuote>();
          for (const qv of snap.quotes) {
            const bid = decimalToPoints(qv.bid, qv.digits, 'down');
            const ask = decimalToPoints(qv.ask, qv.digits, 'up');
            if (bid !== null && ask !== null) out.set(qv.symbol, { bidPoints: bid, askPoints: ask, stale: qv.stale, ts: qv.ts });
          }
          return out;
        },
      },
      async realAllowed(userId) {
        if (!realTradingOn(userId)) return 'off';
        const k = await kyc();
        if (!k) return 'locked';
        return (await k.kyc.allowance(userId)).tradingPaused ? 'locked' : 'ok';
      },
      async allowOrder(userId) { return (await limiter.hit(ORDER_LIMIT, userId)).allowed; },
      // Real money safety: Helogen is the other side of every real trade, so the house's net open volume per symbol
      // (all customers together) is capped. HELOGEN_HOUSE_MAX_LOTS, default 50 lots.
      houseLimitCentilots() { return HOUSE_MAX_CENTILOTS; },
      // A-book / B-book (Step 9): rules from the Admin CMS, re-read every 15 seconds. Default: B book (as before).
      routing,
      sessions: { isOpen: async (symbol) => !controls().flags.isOn('trading.sessions') || sessions.isOpen(symbol) },
      // Swap at the 22:00 UTC rollover (Step 5). Flag trading.swaps off = this server charges none (the worker still does).
      swaps: { rateFor: async (symbol) => (controls().flags.isOn('trading.swaps') ? (await swaps()).rateFor(symbol) : null) },
    });
  })());
}

/** t = the account's type, from the database catalog (Step 1); pricing = the customer's group and own terms (Step 2). */
const toTrade = async (a: { id: string; userId: string; number: string; kind: 'real' | 'demo'; currency: string; leverage: number; status: 'active' | 'archived' }, t: AccountType | undefined): Promise<TradeAccount | null> => {
  if (!t) return null;
  const terms = await (await pricing()).termsOf(a.userId);
  const swapFree = await (await swaps()).isSwapFree(a.userId, t.id);
  return { pricing: terms, swapFree, id: a.id, userId: a.userId, number: a.number, kind: a.kind, currency: a.currency, leverage: a.leverage, status: a.status, stopOutPercent: t.stopOutPercent, marginCallPercent: t.marginCallPercent, cent: Boolean(t.cent), spreadPercent: t.spreadPercent, commissionPerLotMinor: t.commissionPerLotCents };
};

/** One of the signed-in customer's accounts (ownership checked by AccountsService), as a trading account. */
export async function tradeAccount(actor: Actor, id: unknown): Promise<TradeAccount | null> {
  if (typeof id !== 'string') return null;
  const a = await (await accounts()).get(actor, id);
  if (!a) return null;
  return toTrade({ id: a.id, userId: actor.user.id, number: a.number, kind: a.kind, currency: a.currency, leverage: a.leverage, status: a.status }, a.type);
}

/** System lookup for the stop-loss / take-profit / stop-out sweep (no customer session; never shown to anyone). */
export async function systemAccount(id: string): Promise<TradeAccount | null> {
  const d = await deps();
  if (!d.query) return null;
  const r = (await d.query(`SELECT id, user_id, number, kind, currency, leverage, status, type_id FROM trading_accounts WHERE id = $1`, [id]))[0];
  if (!r) return null;
  const type = (await (await accounts()).catalog.fresh()).find(String(r.type_id));
  return toTrade({ id: String(r.id), userId: String(r.user_id), number: String(r.number), kind: r.kind as 'real' | 'demo', currency: String(r.currency), leverage: Number(r.leverage), status: r.status as 'active' | 'archived' }, type);
}
