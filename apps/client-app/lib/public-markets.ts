// Market data for the public home page (owner, 2026-12-12): a market view, never an order screen.
// Sources, each named on screen: SiftingIO (forex, metals, energy, US stocks; key from the API integrations page or the
// vault) and Binance public candles (crypto). Nothing here invents a price: no key or no answer shows as "unavailable",
// a closed market as "closed", old data as "delayed" with its time.
//
// One server-side cache for every visitor: browsers ask this server (GET /api/public/markets/...), never the providers,
// so a busy home page does not multiply provider calls. SiftingIO's free plan allows 1 stream with 5 live symbols and
// 10,000 REST calls a month: the stream follows the symbols people are looking at, and the call budget (CallBudget)
// spreads the month's calls; past that the last data is shown as delayed.
import {
  SiftingRest, SiftingStream, CallBudget, SiftingError, BinanceKlines, KlinesError,
  aggregate, applyPrice, mergeBars, marketOpen, tfMs, type Bar, type Timeframe,
} from '@helogen/market';
import { integrations } from './integrations';
import { market } from './market';

import { INSTRUMENTS, BY_SYMBOL, SEED, type MarketCat, type Instrument } from './public-catalog';
export { INSTRUMENTS, MARKET_CATS, type MarketCat } from './public-catalog';

export type FeedState = 'live' | 'delayed' | 'closed' | 'unavailable' | 'nokey';
export interface QuoteRow {
  symbol: string; name: string; cat: MarketCat; digits: number; source: 'SiftingIO' | 'Binance';
  state: FeedState; last: number | null; bid: number | null; ask: number | null; changePct: number | null; changeBasis: '24h' | 'day' | null;
  at: number | null; trade: string | null;
}
export interface ChartAnswer extends QuoteRow { tf: Timeframe; bars: Bar[]; full: boolean }

interface Series { bars: Bar[]; fetchedAt: number; liveAt: number; pending: Promise<void> | null; error: string | null; earliest?: number }
/** How far back each frame asks (forex/commodities ask newest-first, so weekends cost nothing). */
const SPAN_DAYS: Record<Timeframe, number> = { '1m': 10, '5m': 30, '15m': 60, '30m': 120, '1h': 365, '4h': 365, '1D': 3 * 365, '1W': 12 * 365, '1M': 30 * 365 };
/** US stocks answer oldest-first only: a window that holds at most ~2,000 bars, so the newest are included. */
const STOCK_DAYS: Record<Timeframe, number> = { '1m': 2, '5m': 8, '15m': 20, '30m': 40, '1h': 90, '4h': 170, '1D': 2 * 365, '1W': 10 * 365, '1M': 25 * 365 };
const INTERVAL: Record<Timeframe, '1m' | '5m' | '15m' | '30m' | '1h' | '1d' | '1w' | '1mo'> = { '1m': '1m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '1h', '4h': '1h', '1D': '1d', '1W': '1w', '1M': '1mo' };
const BARS = 300;
const LIVE_MS = 30_000;
/** Waits for `p`, but never longer than `ms` (the caller then answers with what it has). */
const wait = (p: Promise<unknown>, ms: number) => Promise.race([p.then(() => undefined, () => undefined), new Promise<void>((r) => setTimeout(r, ms))]);

class PublicMarkets {
  private readonly series = new Map<string, Series>();
  private readonly klines = new BinanceKlines();
  private tickers: { at: number; rows: Map<string, { last: number; changePct: number; t: number }>; pending: Promise<void> | null } = { at: 0, rows: new Map(), pending: null };
  private keySig = '';
  private rest: SiftingRest | null = null;
  private stream: SiftingStream | null = null;
  private offTick: (() => void) | null = null;
  private budget = new CallBudget({ monthly: Number(process.env.SIFTINGIO_MONTHLY_CALLS) || 10_000, burst: 30 });
  private tradeable: { at: number; set: Set<string> } = { at: 0, set: new Set() };

  /** SiftingIO clients for the active key (a new key replaces them within seconds; no key = none). */
  private async sifting(): Promise<{ rest: SiftingRest; stream: SiftingStream } | null> {
    let key: string;
    try { const a = await (await integrations()).get('siftingio'); key = a.on ? a.values.apiKey ?? '' : ''; } catch { key = ''; }
    if (key !== this.keySig) {
      this.offTick?.(); this.offTick = null;
      if (!key) this.stream?.stop();
      this.rest = null; this.stream = null; this.keySig = key;
      if (key) {
        try {
          this.rest = new SiftingRest({ apiKey: key, budget: this.budget });
          this.stream = sharedStream(key);
          this.offTick = this.stream.onTick((t) => {
            for (const [k, s] of this.series) if (k.startsWith(`${t.symbol}:`)) applyPrice(s.bars, k.slice(t.symbol.length + 1) as Timeframe, t.price, t.t);
          });
          for (const s of SEED) this.stream.want(BY_SYMBOL.get(s)!.venue!, s);
        } catch { this.rest = null; this.stream = null; }
      }
    }
    return this.rest && this.stream ? { rest: this.rest, stream: this.stream } : null;
  }

  private async tradeableSet(): Promise<Set<string>> {
    if (Date.now() - this.tradeable.at < 60_000) return this.tradeable.set;
    try {
      const st = await (await market()).config.state();
      this.tradeable = { at: Date.now(), set: new Set(st.symbols.filter((s) => s.enabled && s.tradeMode === 'open').map((s) => s.symbol)) };
    } catch { this.tradeable = { at: Date.now(), set: this.tradeable.set }; }
    return this.tradeable.set;
  }

  /** History for one symbol and frame: loaded once, then kept current by the stream or by short refreshes. */
  private async load(inst: Instrument, tf: Timeframe, sift: { rest: SiftingRest; stream: SiftingStream } | null, priority: 'high' | 'low', watch: boolean): Promise<Series> {
    const key = `${inst.symbol}:${tf}`;
    let s = this.series.get(key);
    if (!s) { s = { bars: [], fetchedAt: 0, liveAt: 0, pending: null, error: null }; this.series.set(key, s); }
    const now = Date.now();
    if (inst.src === 'binance') {
      // Crypto: full history once (and every 30 min), the newest two candles at most every 2 seconds.
      const full = !s.bars.length || now - s.fetchedAt > 30 * 60_000;
      if (!s.pending && (full || now - s.liveAt >= 2_000)) {
        s.pending = (async () => {
          try {
            const got = await this.klines.bars(inst.symbol, tf, full ? BARS : 2);
            if (full) { s.bars = got; s.fetchedAt = Date.now(); } else mergeBars(s.bars, got, BARS * 2);
            s.liveAt = Date.now(); s.error = null;
          } catch (e) { s.error = e instanceof KlinesError ? e.code : 'down'; }
        })().finally(() => { s.pending = null; });
      }
      // First load: wait for it. After a quiet spell: wait a little (at most 2 s) so the answer is fresh, not "delayed".
      if (!s.bars.length && s.pending) await s.pending;
      else if (s.pending && now - s.liveAt >= 10_000) await wait(s.pending, 2_000);
      return s;
    }
    if (!sift) { s.error = 'nokey'; return s; }
    if (watch) sift.stream.want(inst.venue!, inst.symbol); // only charts people open steer the stream
    const open = marketOpen(inst.session, now);
    const live = sift.stream.live(inst.symbol);
    // How old the history may get: the stream keeps a live symbol current; a closed market does not move.
    const quiet = s.error !== null && s.error !== 'budget' && s.error !== 'paused'; // it failed for a reason waiting fixes
    const maxAge = !s.bars.length ? (quiet ? 10 * 60_000 : 0) : live || !open ? 6 * 3_600_000 : Math.min(60 * 60_000, Math.max(5 * 60_000, tfMs(tf)));
    if (!s.pending && now - s.fetchedAt >= maxAge && !(s.error === 'not_in_plan' && now - s.fetchedAt < 3_600_000)) {
      s.pending = (async () => {
        try {
          const stocks = inst.venue === 'stocks';
          const days = (stocks ? STOCK_DAYS : SPAN_DAYS)[tf];
          let start = Math.max(now - days * 86_400_000, s.earliest ?? 0);
          const ask = (st: number) => sift.rest.bars(inst.venue!, inst.symbol, { interval: INTERVAL[tf], start: st, limit: tf === '4h' ? BARS * 4 : stocks ? 2000 : BARS, order: stocks ? 'asc' : 'desc', priority: s.bars.length ? 'low' : priority });
          let got: Bar[];
          try { got = await ask(start); } catch (e) {
            if (e instanceof SiftingError && e.code === 'no_data' && e.earliest && e.earliest > start) { s.earliest = e.earliest; start = e.earliest; got = await ask(start); } else throw e;
          }
          if (tf === '4h') got = aggregate(got, '4h');
          got = got.slice(-BARS);
          // Prices the stream brought in while this call ran are laid over the history.
          const tick = sift.stream.tick(inst.symbol);
          if (got.length) {
            s.bars = got;
            if (tick) applyPrice(s.bars, tf, tick.price, tick.t);
          }
          s.fetchedAt = Date.now(); s.error = got.length ? null : 'no_data';
        } catch (e) {
          s.error = e instanceof SiftingError ? e.code : 'down';
          if (s.error !== 'budget' && s.error !== 'paused') s.fetchedAt = Date.now(); // try again after the usual wait
        }
      })().finally(() => { s.pending = null; });
    }
    if (!s.bars.length && s.pending) await s.pending;
    return s;
  }

  private async crypto24h(): Promise<void> {
    const t = this.tickers;
    const age = Date.now() - t.at;
    if (age < 5_000) return;
    if (t.pending) return age > 15_000 ? wait(t.pending, 2_000) : undefined;
    t.pending = (async () => {
      try {
        const rows = await this.klines.tickers(INSTRUMENTS.filter((i) => i.src === 'binance').map((i) => i.symbol));
        t.rows = new Map(rows.map((r) => [r.symbol, r])); t.at = Date.now();
      } catch { t.at = Date.now() - 2_000; } // try again a little sooner
    })().finally(() => { t.pending = null; });
    // No prices yet: wait for them. Quiet for a while: wait a little, so the answer is fresh rather than "delayed".
    if (!t.rows.size) await t.pending;
    else if (age > 15_000) await wait(t.pending, 2_000);
  }

  private row(inst: Instrument, sift: { stream: SiftingStream } | null, trade: Set<string>, s?: Series): QuoteRow {
    const now = Date.now();
    const base = {
      symbol: inst.symbol, name: inst.name, cat: inst.cat, digits: inst.digits, source: inst.src === 'binance' ? 'Binance' as const : 'SiftingIO' as const,
      trade: inst.trade && trade.has(inst.trade) ? inst.trade : null,
    };
    if (inst.src === 'binance') {
      const tk = this.tickers.rows.get(inst.symbol);
      const lastBar = s?.bars[s.bars.length - 1];
      const last = lastBar?.c ?? tk?.last ?? null;
      const at = s?.liveAt || tk?.t || null;
      const fresh = s ? now - s.liveAt < 20_000 : Boolean(tk) && now - this.tickers.at < 20_000;
      return { ...base, state: last === null ? 'unavailable' : fresh ? 'live' : 'delayed', last, bid: null, ask: null, changePct: tk?.changePct ?? null, changeBasis: tk ? '24h' : null, at };
    }
    if (!sift) return { ...base, state: 'nokey', last: null, bid: null, ask: null, changePct: null, changeBasis: null, at: null };
    const daily = this.series.get(`${inst.symbol}:1D`)?.bars ?? [];
    const prevDay = daily.length >= 2 ? daily[daily.length - 2]!.c : null;
    const tick = sift.stream.tick(inst.symbol);
    const lastBar = s?.bars[s.bars.length - 1] ?? daily[daily.length - 1];
    const last = tick?.price ?? lastBar?.c ?? null;
    const at = tick?.t ?? lastBar?.t ?? null;
    const open = marketOpen(inst.session, now);
    const state: FeedState = last === null ? 'unavailable' : !open ? 'closed' : tick && sift.stream.live(inst.symbol) && now - tick.at < LIVE_MS ? 'live' : 'delayed';
    const changePct = last !== null && prevDay ? ((last - prevDay) / prevDay) * 100 : null;
    return { ...base, state, last, bid: tick?.bid ?? null, ask: tick?.ask ?? null, changePct, changeBasis: changePct === null ? null : 'day', at };
  }

  /** One chart: bars (all, or those at or after `since`) and the price line. */
  async chart(symbol: string, tf: Timeframe, since: number | null): Promise<ChartAnswer | null> {
    const inst = BY_SYMBOL.get(symbol);
    if (!inst) return null;
    const [sift, trade] = await Promise.all([this.sifting(), this.tradeableSet()]);
    if (inst.src === 'binance') void this.crypto24h();
    const s = await this.load(inst, tf, sift, 'high', true);
    // The day's change for SiftingIO markets comes from daily bars (loaded quietly, low priority).
    if (inst.src === 'sifting' && tf !== '1D' && sift) void this.load(inst, '1D', sift, 'low', false);
    const bars = since === null ? s.bars : s.bars.filter((b) => b.t >= since);
    const r = this.row(inst, sift, trade, s);
    const state: FeedState = !s.bars.length ? (s.error === 'nokey' ? 'nokey' : 'unavailable') : r.state;
    return { ...r, state, tf, bars: bars.map((b) => ({ ...b })), full: since === null };
  }

  /** Every market with its latest price, for the market picker and the market cards. */
  async list(): Promise<QuoteRow[]> {
    const [sift, trade] = await Promise.all([this.sifting(), this.tradeableSet()]);
    await this.crypto24h();
    if (sift) for (const inst of INSTRUMENTS) if (inst.src === 'sifting') void this.load(inst, '1D', sift, 'low', false);
    return INSTRUMENTS.map((inst) => this.row(inst, sift, trade));
  }
}

/** One stream per server process and key (a dev reload keeps it; SiftingIO's free plan allows a single connection). */
function sharedStream(key: string): SiftingStream {
  const g = globalThis as typeof globalThis & { __helogenSiftingStream?: { key: string; stream: SiftingStream } };
  if (g.__helogenSiftingStream?.key === key) return g.__helogenSiftingStream.stream;
  g.__helogenSiftingStream?.stream.stop();
  const stream = new SiftingStream({ apiKey: key, onLog: (m) => console.warn(m) });
  g.__helogenSiftingStream = { key, stream };
  return stream;
}

const g = globalThis as typeof globalThis & { __helogenPublicMarkets1?: PublicMarkets };
export function publicMarkets(): PublicMarkets {
  return (g.__helogenPublicMarkets1 ??= new PublicMarkets());
}
