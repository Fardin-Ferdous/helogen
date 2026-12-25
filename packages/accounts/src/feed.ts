/**
 * Demo price feed with a stale flag and a circuit breaker (CLAUDE.md 15).
 *
 *  - Prices are integers in "points" inside, and decimal strings outside. Never floats on screen.
 *  - Every call to the price source has a timeout. After 3 failures in a row the breaker OPENS:
 *    calls stop for 10 seconds (no hammering a broken source), then one test call is allowed.
 *  - If the source fails, the last good prices are shown marked "stale". With no good prices
 *    at all, the status is "down". Screens show a banner and pause price-based actions.
 */
import { createHash } from 'node:crypto';

export interface Instrument { symbol: string; name: string; digits: number; startMid: number; spreadPoints: number; volatility: number }
export const INSTRUMENTS: readonly Instrument[] = [
  { symbol: 'EURUSD', name: 'Euro / US Dollar', digits: 5, startMid: 108_450, spreadPoints: 2, volatility: 6 },
  { symbol: 'GBPUSD', name: 'British Pound / US Dollar', digits: 5, startMid: 127_120, spreadPoints: 3, volatility: 8 },
  { symbol: 'USDJPY', name: 'US Dollar / Japanese Yen', digits: 3, startMid: 151_230, spreadPoints: 3, volatility: 9 },
  { symbol: 'XAUUSD', name: 'Gold / US Dollar', digits: 2, startMid: 265_040, spreadPoints: 12, volatility: 40 },
  { symbol: 'BTCUSD', name: 'Bitcoin / US Dollar', digits: 2, startMid: 9_712_300, spreadPoints: 1500, volatility: 2500 },
  { symbol: 'USOIL', name: 'Crude Oil', digits: 2, startMid: 7_125, spreadPoints: 3, volatility: 4 },
];

export interface RawQuote { symbol: string; bidPoints: number; askPoints: number; ts: number }
export interface PriceSource { fetch(): Promise<RawQuote[]> }

export interface QuoteView { symbol: string; name: string; bid: string; ask: string; spread: string; direction: 'up' | 'down' | 'flat'; stale: boolean; ts: number }
export type FeedStatus = 'live' | 'stale' | 'down';
export interface FeedSnapshot { status: FeedStatus; quotes: QuoteView[]; asOf: number | null }

/** Integer points → decimal string with exactly `digits` decimals, no float maths. */
export function pointsToDecimal(points: number, digits: number): string {
  if (!Number.isSafeInteger(points)) throw new Error('bad points');
  const neg = points < 0;
  const s = String(Math.abs(points)).padStart(digits + 1, '0');
  const out = digits ? `${s.slice(0, -digits)}.${s.slice(-digits)}` : s;
  return neg ? `-${out}` : out;
}

/* ---------------- demo source (random walk, reproducible) ---------------- */
export type DemoMode = 'ok' | 'down' | 'slow' | 'frozen';

export class DemoSource implements PriceSource {
  private mids = new Map<string, number>();
  private step = 0;
  private frozenTs: number | null = null;
  constructor(private readonly opts: { seed?: string; now?: () => number; mode?: () => DemoMode; slowMs?: number } = {}) {
    for (const i of INSTRUMENTS) this.mids.set(i.symbol, i.startMid);
  }
  private rand(symbol: string): number {
    const h = createHash('sha256').update(`${this.opts.seed ?? 'helogen'}:${symbol}:${this.step}`).digest();
    return h.readUInt32BE(0) / 0xffffffff; // 0..1, reproducible for tests
  }
  async fetch(): Promise<RawQuote[]> {
    const mode = this.opts.mode?.() ?? 'ok';
    const now = this.opts.now?.() ?? Date.now();
    if (mode === 'down') throw new Error('demo feed down');
    if (mode === 'slow') await new Promise((r) => setTimeout(r, this.opts.slowMs ?? 5_000));
    if (mode === 'frozen') this.frozenTs ??= now; else this.frozenTs = null;
    if (mode !== 'frozen') this.step++;
    return INSTRUMENTS.map((i) => {
      let mid = this.mids.get(i.symbol)!;
      if (mode !== 'frozen') {
        mid = Math.max(i.spreadPoints * 10, mid + Math.round((this.rand(i.symbol) - 0.5) * 2 * i.volatility));
        this.mids.set(i.symbol, mid);
      }
      const half = Math.ceil(i.spreadPoints / 2);
      return { symbol: i.symbol, bidPoints: mid - half, askPoints: mid - half + i.spreadPoints, ts: this.frozenTs ?? now };
    });
  }
}

/* ---------------- circuit breaker ---------------- */
export class BreakerOpenError extends Error { constructor() { super('circuit open'); } }

export class CircuitBreaker {
  private failures = 0;
  private openedAt: number | null = null;
  private trial = false;
  constructor(private readonly opts: { threshold?: number; cooldownMs?: number; timeoutMs?: number; now?: () => number } = {}) {}
  private get now() { return (this.opts.now ?? Date.now)(); }
  get state(): 'closed' | 'open' | 'half-open' {
    if (this.openedAt === null) return 'closed';
    return this.now - this.openedAt >= (this.opts.cooldownMs ?? 10_000) ? 'half-open' : 'open';
  }
  async call<T>(fn: () => Promise<T>): Promise<T> {
    const s = this.state;
    if (s === 'open' || (s === 'half-open' && this.trial)) throw new BreakerOpenError();
    if (s === 'half-open') this.trial = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        fn(),
        new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error('timeout')), this.opts.timeoutMs ?? 1_500); }),
      ]);
      this.failures = 0; this.openedAt = null; this.trial = false;
      return result;
    } catch (e) {
      this.failures++;
      this.trial = false;
      if (s === 'half-open' || this.failures >= (this.opts.threshold ?? 3)) this.openedAt = this.now;
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }
}

/* ---------------- feed (what screens use) ---------------- */
export class PriceFeed {
  private last = new Map<string, RawQuote>();
  private prev = new Map<string, number>();
  private readonly breaker: CircuitBreaker;
  private inflight: Promise<void> | null = null;
  private fetchedAt = 0;

  constructor(private readonly source: PriceSource, private readonly opts: { staleAfterMs?: number; minIntervalMs?: number; now?: () => number; breaker?: CircuitBreaker } = {}) {
    this.breaker = opts.breaker ?? new CircuitBreaker({ now: opts.now });
  }
  private get now() { return (this.opts.now ?? Date.now)(); }

  /** Many viewers share one source call per interval. */
  private async refresh(): Promise<void> {
    if (this.now - this.fetchedAt < (this.opts.minIntervalMs ?? 1_000)) return;
    this.inflight ??= (async () => {
      try {
        const quotes = await this.breaker.call(() => this.source.fetch());
        for (const q of quotes) {
          const inst = INSTRUMENTS.find((i) => i.symbol === q.symbol);
          if (!inst || !Number.isSafeInteger(q.bidPoints) || !Number.isSafeInteger(q.askPoints) || q.bidPoints <= 0 || q.askPoints < q.bidPoints) continue; // never show nonsense prices
          const old = this.last.get(q.symbol);
          if (old) this.prev.set(q.symbol, old.bidPoints);
          this.last.set(q.symbol, q);
        }
      } catch { /* keep last good prices; status shows stale/down */ }
      finally { this.fetchedAt = this.now; this.inflight = null; }
    })();
    await this.inflight;
  }

  async snapshot(): Promise<FeedSnapshot> {
    await this.refresh();
    const staleAfter = this.opts.staleAfterMs ?? 5_000;
    const quotes: QuoteView[] = [];
    for (const inst of INSTRUMENTS) {
      const q = this.last.get(inst.symbol);
      if (!q) continue;
      const before = this.prev.get(inst.symbol);
      quotes.push({
        symbol: inst.symbol, name: inst.name,
        bid: pointsToDecimal(q.bidPoints, inst.digits), ask: pointsToDecimal(q.askPoints, inst.digits),
        spread: String(q.askPoints - q.bidPoints),
        direction: before === undefined || before === q.bidPoints ? 'flat' : q.bidPoints > before ? 'up' : 'down',
        stale: this.now - q.ts > staleAfter, ts: q.ts,
      });
    }
    if (!quotes.length) return { status: 'down', quotes, asOf: null };
    const asOf = Math.min(...quotes.map((q) => q.ts));
    return { status: quotes.some((q) => q.stale) ? 'stale' : 'live', quotes, asOf };
  }
}
