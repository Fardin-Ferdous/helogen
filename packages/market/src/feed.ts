/**
 * The live market: provider prices + Admin CMS settings → what customers see, and whether a trade may happen.
 *
 *  - One provider call per interval (1 s) for the whole server, however many people watch (CLAUDE.md 15: each
 *    provider has its own circuit breaker with a timeout; Binance also retries once with backoff).
 *  - Bad data is refused: zero, crossed, non-decimal, or a jump larger than `maxJumpBp` from the last good price.
 *    A jump is accepted only after it is seen 3 times in a row (a real market move, not a single bad tick).
 *  - Old prices are marked stale after `staleAfterMs`; stale prices can never be traded.
 *  - Production never shows prices from a provider that is not live (the demo walk).
 *  - Trading switches: whole market paused (with reason) > symbol off > symbol paused > close only.
 */
import { CircuitBreaker } from '@helogen/accounts';
import { customerPrice, pointsToDecimal, toE8 } from './price.ts';
import { ProviderHttpError, type PriceProvider } from './providers.ts';
import type { MarketConfigService, SymbolConfig, TradeMode, Category } from './config.ts';

export type FeedStatus = 'live' | 'stale' | 'down';
export interface QuoteView {
  symbol: string; name: string; category: Category; digits: number;
  bid: string; ask: string; spread: string; direction: 'up' | 'down' | 'flat'; stale: boolean; ts: number;
  trade: TradeMode; demo: boolean;
}
export interface StaffQuoteView extends QuoteView { provider: string; source: string; rawBid: string; rawAsk: string; markupPoints: number; minSpreadPoints: number; enabled: boolean }
export interface ProviderHealth { id: string; label: string; live: boolean; breaker: 'closed' | 'open' | 'half-open'; lastOk: number | null; lastError: string | null; used: boolean }
export interface MarketSnapshot { status: FeedStatus; tradingPaused: boolean; pauseReason: string | null; quotes: QuoteView[]; asOf: number | null }
export interface StaffSnapshot extends Omit<MarketSnapshot, 'quotes'> { quotes: StaffQuoteView[]; missing: string[]; providers: ProviderHealth[]; settingsOk: boolean; staleAfterMs: number; maxJumpBp: number }

export type TradeRefusal = 'unknown' | 'disabled' | 'market_paused' | 'symbol_paused' | 'close_only' | 'no_price' | 'stale';
export type TradeCheck =
  | { ok: true; symbol: string; bid: string; ask: string; bidPoints: number; askPoints: number; digits: number; ts: number; provider: string; markupPoints: number }
  | { ok: false; reason: TradeRefusal; message: string };
export const TRADE_REFUSAL_TEXT: Record<TradeRefusal, string> = {
  unknown: 'This symbol is not offered.',
  disabled: 'This symbol is not offered right now.',
  market_paused: 'Trading is paused for now. Please try again later.',
  symbol_paused: 'Trading in this symbol is paused for now.',
  close_only: 'You can only close trades in this symbol for now.',
  no_price: 'There is no price right now. Please try again shortly.',
  stale: 'Prices are delayed. Please try again shortly.',
};

interface Raw { bid: string; ask: string; ts: number }
/** One-minute price bar of the customer bid, in whole points (t = start of the minute, ms). */
export interface Candle { t: number; o: number; h: number; l: number; c: number }
const CANDLE_MS = 60_000;
const MAX_CANDLES = 360; // 6 hours of 1-minute bars per symbol, in memory
const key = (provider: string, source: string) => `${provider}:${source}`;

export class MarketFeed {
  private raw = new Map<string, Raw>();
  private prevBid = new Map<string, number>(); // per symbol, customer bid points
  private lastBid = new Map<string, number>();
  private bars = new Map<string, Candle[]>();
  private suspect = new Map<string, number>();
  private health = new Map<string, { lastOk: number | null; lastError: string | null; used: boolean }>();
  private breakers = new Map<string, CircuitBreaker>();
  private inflight: Promise<void> | null = null;
  private busy = new Map<string, Promise<void>>();
  private fetchedAt = -Infinity;
  private readonly providers: Map<string, PriceProvider>;

  constructor(private readonly opts: {
    config: MarketConfigService; providers: readonly PriceProvider[]; production: boolean;
    minIntervalMs?: number; now?: () => number; breakerTimeoutMs?: number;
    /** Make snapshot() wait for the fetch (tests; the back office, whose pages are opened now and then, not polled). */
    waitOnSnapshot?: boolean;
  }) {
    this.providers = new Map(opts.providers.map((p) => [p.id, p]));
    for (const p of opts.providers) this.breakers.set(p.id, new CircuitBreaker({ now: opts.now, threshold: 3, cooldownMs: 10_000, timeoutMs: opts.breakerTimeoutMs ?? 9_000 }));
  }
  private get now() { return (this.opts.now ?? Date.now)(); }

  /** A provider may serve a symbol only if it is registered — and live, on the production site. */
  private usable(s: SymbolConfig): PriceProvider | null {
    const p = this.providers.get(s.provider);
    return p && (p.live || !this.opts.production) ? p : null;
  }

  /**
   * Asks every provider in use for new prices. Each provider runs on its own (2026-12-14): a slow one (a REST source
   * that needs a second) no longer holds back the fast ones (WebSocket ticks answered at once). A provider still busy
   * from the last round is not asked again; the caller waits for every round in flight, so a trade check always
   * sees answers at least as new as its own call.
   */
  private async refresh(): Promise<void> {
    if (this.now - this.fetchedAt < (this.opts.minIntervalMs ?? 1_000) && !this.busy.size) return;
    this.inflight ??= (async () => {
      try {
        const st = await this.opts.config.state();
        const bySource = new Map<string, Set<string>>();
        for (const s of st.symbols) {
          const p = this.usable(s);
          if (!p) continue;
          (bySource.get(p.id) ?? bySource.set(p.id, new Set()).get(p.id)!).add(s.sourceSymbol);
        }
        for (const [id, h] of this.health) this.health.set(id, { ...h, used: bySource.has(id) });
        const due = this.now - this.fetchedAt >= (this.opts.minIntervalMs ?? 1_000);
        for (const [id, sources] of bySource) {
          if (this.busy.has(id) || !due) continue;
          this.busy.set(id, (async () => {
            const h = this.health.get(id) ?? { lastOk: null, lastError: null, used: true };
            try {
              const quotes = await this.breakers.get(id)!.call(() => this.providers.get(id)!.fetch([...sources]));
              for (const q of quotes) if (sources.has(q.source)) this.accept(id, q.source, q, st.settings.maxJumpBp);
              this.health.set(id, { lastOk: this.now, lastError: null, used: true });
            } catch (e) {
              this.health.set(id, { ...h, used: true, lastError: e instanceof Error ? e.message.slice(0, 120) : 'failed' });
            } finally { this.busy.delete(id); }
          })());
        }
        if (due) this.fetchedAt = this.now;
      } finally { this.inflight = null; }
    })();
    await this.inflight;
    await Promise.all([...this.busy.values()]);
  }

  /** Keep a provider price unless it is nonsense or jumped too far (accepted after 3 such ticks in a row). */
  private accept(provider: string, source: string, q: { bid: string; ask: string; ts: number }, maxJumpBp: number) {
    const k = key(provider, source);
    const bid = toE8(q.bid), ask = toE8(q.ask);
    if (bid === null || ask === null || bid <= 0n || ask < bid || !Number.isFinite(q.ts)) return;
    const old = this.raw.get(k);
    if (old) {
      const ob = toE8(old.bid)!, oa = toE8(old.ask)!;
      const mid = (bid + ask) / 2n, omid = (ob + oa) / 2n;
      const diff = mid > omid ? mid - omid : omid - mid;
      if (omid > 0n && diff * 10_000n > omid * BigInt(maxJumpBp)) {
        const n = (this.suspect.get(k) ?? 0) + 1;
        this.suspect.set(k, n);
        if (n < 3) return;
      }
    }
    this.suspect.delete(k);
    this.raw.set(k, { bid: q.bid, ask: q.ask, ts: q.ts });
  }

  private view(s: SymbolConfig, st: { tradingPaused: boolean; ok: boolean; staleAfterMs: number }): { view: QuoteView; raw: Raw; bidPoints: number; askPoints: number } | null {
    const p = this.usable(s);
    if (!p) return null;
    const r = this.raw.get(key(p.id, s.sourceSymbol));
    if (!r) return null;
    const px = customerPrice(r.bid, r.ask, s);
    if (!px) return null;
    this.bar(s.symbol, r.ts, px.bid);
    const last = this.lastBid.get(s.symbol);
    if (last !== undefined && last !== px.bid) this.prevBid.set(s.symbol, last);
    this.lastBid.set(s.symbol, px.bid);
    const before = this.prevBid.get(s.symbol);
    return {
      raw: r, bidPoints: px.bid, askPoints: px.ask,
      view: {
        symbol: s.symbol, name: s.name, category: s.category, digits: s.digits,
        bid: pointsToDecimal(px.bid, s.digits), ask: pointsToDecimal(px.ask, s.digits), spread: String(px.ask - px.bid),
        direction: before === undefined || before === px.bid ? 'flat' : px.bid > before ? 'up' : 'down',
        stale: this.now - r.ts > st.staleAfterMs, ts: r.ts,
        trade: st.tradingPaused || !st.ok ? 'paused' : s.tradeMode, demo: !p.live,
      },
    };
  }

  private bar(symbol: string, ts: number, bid: number) {
    if (!Number.isFinite(ts) || !Number.isSafeInteger(bid)) return;
    const t = Math.floor(ts / CANDLE_MS) * CANDLE_MS;
    const list = this.bars.get(symbol) ?? this.bars.set(symbol, []).get(symbol)!;
    const lastBar = list[list.length - 1];
    if (lastBar && lastBar.t === t) { lastBar.h = Math.max(lastBar.h, bid); lastBar.l = Math.min(lastBar.l, bid); lastBar.c = bid; return; }
    if (lastBar && t < lastBar.t) return; // an older quote arriving late never rewrites history
    list.push({ t, o: bid, h: bid, l: bid, c: bid });
    if (list.length > MAX_CANDLES) list.splice(0, list.length - MAX_CANDLES);
  }

  /** One-minute bars of a shown symbol's customer bid (customer prices only), oldest first. */
  async candles(symbol: string): Promise<{ symbol: string; digits: number; candles: Candle[] } | null> {
    await this.snapshot();
    const st = await this.opts.config.state();
    const s = st.symbols.find((x) => x.symbol === symbol && x.enabled);
    if (!s) return null;
    return { symbol: s.symbol, digits: s.digits, candles: (this.bars.get(s.symbol) ?? []).map((c) => ({ ...c })) };
  }

  /** Bars of every shown symbol from `sinceMs` on (for the trade worker to save as chart history). */
  async allCandles(sinceMs: number): Promise<{ symbol: string; digits: number; candles: Candle[] }[]> {
    await this.snapshot();
    const st = await this.opts.config.state();
    return st.symbols.filter((s) => s.enabled).map((s) => ({ symbol: s.symbol, digits: s.digits, candles: (this.bars.get(s.symbol) ?? []).filter((c) => c.t >= sinceMs).map((c) => ({ ...c })) }))
      .filter((x) => x.candles.length);
  }

  /** What customers see: shown symbols only, customer prices only (no provider prices, no markup). */
  async snapshot(): Promise<MarketSnapshot> {
    // Screens poll every few seconds: once prices exist, answer at once with what we have and fetch newer prices
    // in the background (each quote still says how old it is, and goes stale on its own). Orders never use this
    // path: tradeCheck always waits for a fresh fetch. After a quiet spell (no fetch within the stale limit) the
    // first screen waits too, so nobody opening the site sees a "prices are delayed" flash for old prices.
    const st0 = await this.opts.config.state();
    const recent = this.now - this.fetchedAt < st0.settings.staleAfterMs;
    if (this.raw.size > 0 && recent && !this.opts.waitOnSnapshot) void this.refresh().catch(() => undefined);
    else await this.refresh();
    const st = await this.opts.config.state();
    const quotes: QuoteView[] = [];
    for (const s of st.symbols) {
      if (!s.enabled) continue;
      const v = this.view(s, { ...st.settings, ok: st.ok });
      if (v) quotes.push(v.view);
    }
    const paused = st.settings.tradingPaused || !st.ok;
    if (!quotes.length) return { status: 'down', tradingPaused: paused, pauseReason: paused ? 'paused' : null, quotes, asOf: null };
    return {
      status: quotes.some((q) => q.stale) ? 'stale' : 'live', tradingPaused: paused, pauseReason: paused ? 'paused' : null,
      quotes, asOf: Math.min(...quotes.map((q) => q.ts)),
    };
  }

  /** What the Admin CMS sees: every symbol, provider and customer prices side by side, provider health. */
  async staffSnapshot(): Promise<StaffSnapshot> {
    await this.refresh();
    const st = await this.opts.config.state();
    const quotes: StaffQuoteView[] = [];
    const missing: string[] = [];
    for (const s of st.symbols) {
      const v = this.view(s, { ...st.settings, ok: st.ok });
      if (!v) { missing.push(s.symbol); continue; }
      quotes.push({ ...v.view, provider: s.provider, source: s.sourceSymbol, rawBid: v.raw.bid, rawAsk: v.raw.ask, markupPoints: s.markupPoints, minSpreadPoints: s.minSpreadPoints, enabled: s.enabled });
    }
    const shown = quotes.filter((q) => q.enabled);
    const paused = st.settings.tradingPaused || !st.ok;
    return {
      status: !shown.length ? 'down' : shown.some((q) => q.stale) ? 'stale' : 'live',
      tradingPaused: paused, pauseReason: st.settings.pauseReason ?? (st.ok ? null : 'settings unavailable'),
      quotes, missing, asOf: shown.length ? Math.min(...shown.map((q) => q.ts)) : null, settingsOk: st.ok,
      staleAfterMs: st.settings.staleAfterMs, maxJumpBp: st.settings.maxJumpBp,
      providers: [...this.providers.values()].map((p) => {
        const h = this.health.get(p.id);
        return { id: p.id, label: p.label, live: p.live, breaker: this.breakers.get(p.id)!.state, lastOk: h?.lastOk ?? null, lastError: h?.lastError ?? null, used: h?.used ?? false };
      }),
    };
  }

  /**
   * May a customer trade this symbol now, and at what price? The trading screen (step 6) calls this on the server
   * for every order; it never trusts a price from the browser.
   */
  async tradeCheck(symbol: string, intent: 'open' | 'close'): Promise<TradeCheck> {
    const no = (reason: TradeRefusal): TradeCheck => ({ ok: false, reason, message: TRADE_REFUSAL_TEXT[reason] });
    await this.refresh();
    const st = await this.opts.config.state();
    const s = st.symbols.find((x) => x.symbol === symbol);
    if (!s || !this.usable(s)) return no('unknown');
    if (!s.enabled) return no('disabled');
    if (st.settings.tradingPaused || !st.ok) return no('market_paused');
    if (s.tradeMode === 'paused') return no('symbol_paused');
    if (s.tradeMode === 'close_only' && intent === 'open') return no('close_only');
    const v = this.view(s, { ...st.settings, ok: st.ok });
    if (!v) return no('no_price');
    if (v.view.stale) return no('stale');
    return { ok: true, symbol, bid: v.view.bid, ask: v.view.ask, bidPoints: v.bidPoints, askPoints: v.askPoints, digits: s.digits, ts: v.view.ts, provider: s.provider, markupPoints: s.markupPoints };
  }

  /** Ask one provider for one symbol now (Admin CMS "check the source" before saving). */
  async probe(provider: string, source: string): Promise<{ ok: true; bid: string; ask: string } | { ok: false; message: string }> {
    const p = this.providers.get(provider);
    if (!p) return { ok: false, message: 'Unknown price provider.' };
    try {
      const q = (await p.fetch([source])).find((x) => x.source === source);
      const b = q && toE8(q.bid), a = q && toE8(q.ask);
      if (!q || !b || !a || b <= 0n || a < b) return { ok: false, message: `${p.label} has no price for ${source}. Check the provider symbol.` };
      return { ok: true, bid: q.bid, ask: q.ask };
    } catch (e) {
      if (e instanceof ProviderHttpError && e.status === 400) return { ok: false, message: `${p.label} has no price for ${source}. Check the provider symbol.` };
      return { ok: false, message: `${p.label} did not answer for ${source}. Check the provider symbol or try again.` };
    }
  }
}
