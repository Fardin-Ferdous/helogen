/**
 * Price providers: where prices come from. Pluggable — a provider is anything with `fetch(sourceSymbols)`.
 *
 *  - BinanceProvider: Binance public market data (no key, nothing secret). REST "book ticker" (best bid / ask).
 *    HTTPS to an allow-listed Binance host only, no redirects, 4-second timeout, one retry with backoff for network
 *    errors and 5xx (never for 4xx / rate limits), answer size capped, every field checked. One unknown symbol does not
 *    blank the others: the request is split per symbol and the bad one is skipped for a minute.
 *  - DemoProvider: random-walk prices for development (and for symbols no live provider has yet, e.g. GBPUSD).
 *    `live = false`: the production site never shows its prices.
 *
 *  - TraderMadeProvider: forex, metals, oil and indices (Step 7). REST "live" endpoint on the fixed host
 *    marketdata.tradermade.com, key from env (TRADERMADE_API_KEY), never put into an error, log or the staff page.
 *    Same safety as Binance, plus: at most 10 symbols per request, an error inside an HTTP 200 answer is an error, and
 *    calls closer than `minGapMs` reuse the last answer (paid plans count every request).
 *  - BinanceFuturesProvider: Binance USD-M futures public "book ticker" (no key). Gold (XAUUSDT), silver (XAGUSDT),
 *    US crude (CLUSDT), Brent (BZUSDT) and other TradFi contracts that track the real market. One call for every
 *    symbol (the endpoint has no list filter), then only the asked symbols are kept.
 *  - HyperliquidProvider: Hyperliquid public order books (no key) on the fixed "xyz" market: GBP and JPY against the
 *    US dollar, also gold, oil and US indices. Source symbol is the coin name ("JPY"); the best bid and ask are read.
 *  Both: HTTPS to one fixed host, no redirects, 4-second timeout, one retry with backoff on network errors and 5xx,
 *  answer size capped, every field checked, calls closer than `minGapMs` reuse the last answer.
 */
import { createHash } from 'node:crypto';
import { DECIMAL } from './price.ts';

export interface ProviderQuote { source: string; bid: string; ask: string; ts: number }
export interface PriceProvider {
  /** Short id stored with each symbol (lower case, e.g. "binance"). */
  readonly id: string;
  readonly label: string;
  /** Real market prices. Only live providers are shown on the production site. */
  readonly live: boolean;
  fetch(sources: readonly string[]): Promise<ProviderQuote[]>;
  /** Ends any open connection (streaming providers); called when the provider is replaced. */
  close?(): void;
}

export const SOURCE_SYMBOL = /^[A-Z0-9]{2,20}$/;

/* ---------------------------------- Binance ---------------------------------- */
export const BINANCE_HOSTS = ['data-api.binance.vision', 'api.binance.com', 'api1.binance.com', 'api2.binance.com', 'api3.binance.com', 'api4.binance.com'] as const;
export class ProviderHttpError extends Error {
  constructor(readonly status: number, readonly code?: number) { super(`provider answered ${status}${code !== undefined ? ` (${code})` : ''}`); }
}
type FetchLike = (url: string, init: RequestInit) => Promise<Response>;
const MAX_BODY = 512 * 1024;

export class BinanceProvider implements PriceProvider {
  readonly id = 'binance';
  readonly label = 'Binance';
  readonly live = true;
  private readonly base: string;
  private readonly bad = new Map<string, number>(); // source symbol → skip until
  constructor(private readonly opts: { baseUrl?: string; fetchImpl?: FetchLike; timeoutMs?: number; now?: () => number; sleep?: (ms: number) => Promise<void> } = {}) {
    const u = new URL(opts.baseUrl ?? 'https://data-api.binance.vision');
    if (u.protocol !== 'https:' || !(BINANCE_HOSTS as readonly string[]).includes(u.hostname) || u.port || u.username || u.password) {
      throw new Error(`BINANCE_API_URL must be https:// on one of: ${BINANCE_HOSTS.join(', ')}`);
    }
    this.base = u.origin;
  }
  private get now() { return this.opts.now?.() ?? Date.now(); }

  async fetch(sources: readonly string[]): Promise<ProviderQuote[]> {
    const want = [...new Set(sources)].filter((s) => SOURCE_SYMBOL.test(s) && (this.bad.get(s) ?? 0) <= this.now);
    if (!want.length) return [];
    const out: ProviderQuote[] = [];
    for (let i = 0; i < want.length; i += 100) {
      const chunk = want.slice(i, i + 100);
      try {
        out.push(...(await this.request(chunk)));
      } catch (e) {
        // -1121 "Invalid symbol": ask one by one so a single wrong symbol cannot blank every price.
        if (!(e instanceof ProviderHttpError && e.status === 400) || chunk.length === 1) throw e;
        for (const s of chunk.slice(0, 50)) {
          try { out.push(...(await this.request([s]))); }
          catch (e2) { if (e2 instanceof ProviderHttpError && e2.status === 400) this.bad.set(s, this.now + 60_000); else throw e2; }
        }
      }
    }
    return out;
  }

  private async request(symbols: string[]): Promise<ProviderQuote[]> {
    const url = symbols.length === 1
      ? `${this.base}/api/v3/ticker/bookTicker?symbol=${symbols[0]}`
      : `${this.base}/api/v3/ticker/bookTicker?symbols=${encodeURIComponent(JSON.stringify(symbols))}`;
    const doFetch = this.opts.fetchImpl ?? ((u: string, init: RequestInit) => fetch(u, init));
    let lastErr: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt) await (this.opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(250);
      try {
        const res = await doFetch(url, { method: 'GET', redirect: 'error', headers: { accept: 'application/json' }, signal: AbortSignal.timeout(this.opts.timeoutMs ?? 4_000) });
        const text = await res.text();
        if (text.length > MAX_BODY) throw new Error('provider answer too large');
        if (!res.ok) {
          let code: number | undefined;
          try { const j = JSON.parse(text) as { code?: unknown }; if (typeof j.code === 'number') code = j.code; } catch { /* not JSON */ }
          const err = new ProviderHttpError(res.status, code);
          if (res.status < 500) throw err; // 4xx (bad symbol, rate limit, ban): retrying makes it worse
          lastErr = err; continue;
        }
        return this.parse(JSON.parse(text) as unknown, new Set(symbols));
      } catch (e) {
        if (e instanceof ProviderHttpError && e.status < 500) throw e;
        lastErr = e;
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error('provider failed');
  }

  private parse(body: unknown, asked: Set<string>): ProviderQuote[] {
    const rows = Array.isArray(body) ? body : [body];
    const ts = this.now;
    const out: ProviderQuote[] = [];
    for (const r of rows.slice(0, 200)) {
      if (!r || typeof r !== 'object') continue;
      const { symbol, bidPrice, askPrice } = r as Record<string, unknown>;
      if (typeof symbol !== 'string' || !asked.has(symbol)) continue; // never accept a symbol we did not ask for
      if (typeof bidPrice !== 'string' || typeof askPrice !== 'string' || !DECIMAL.test(bidPrice) || !DECIMAL.test(askPrice)) continue;
      out.push({ source: symbol, bid: bidPrice, ask: askPrice, ts });
    }
    return out;
  }
}

/* ------------------------------ Shared HTTP for the keyless feeds ------------------------------ */
async function getJson(url: string, init: RequestInit, o: { fetchImpl?: FetchLike; timeoutMs?: number; sleep?: (ms: number) => Promise<void> }, label: string): Promise<unknown> {
  const doFetch = o.fetchImpl ?? ((u: string, i: RequestInit) => fetch(u, i));
  let lastErr: Error = new Error(`${label} did not answer`);
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await (o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(250);
    let res: Response; let text: string;
    try {
      res = await doFetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(o.timeoutMs ?? 4_000) });
      text = await res.text();
    } catch (e) {
      lastErr = new Error(e instanceof Error && e.name === 'TimeoutError' ? `${label} timed out` : `${label} did not answer`);
      continue;
    }
    if (text.length > MAX_BODY) throw new Error('provider answer too large');
    if (!res.ok) {
      const err = new ProviderHttpError(res.status);
      if (res.status < 500) throw err; // bad symbol, rate limit: retrying makes it worse
      lastErr = err; continue;
    }
    try { return JSON.parse(text) as unknown; } catch { throw new Error(`${label} answer is not JSON`); }
  }
  throw lastErr;
}

/** Reuses the last answer for the same symbols when asked again within `minGapMs`. */
class GapCache {
  private last = new Map<string, ProviderQuote>();
  private at = -Infinity;
  private key = '';
  constructor(private readonly gapMs: number, private readonly now: () => number) {}
  hit(want: string[]): ProviderQuote[] | null {
    return want.join(',') === this.key && this.now() - this.at < this.gapMs ? want.flatMap((s) => this.last.get(s) ?? []) : null;
  }
  put(want: string[], out: ProviderQuote[]) { this.last = new Map(out.map((q) => [q.source, q])); this.at = this.now(); this.key = want.join(','); }
}

/* ---------------------------------- Binance futures ---------------------------------- */
export const BINANCE_FUTURES_HOST = 'fapi.binance.com';
export class BinanceFuturesProvider implements PriceProvider {
  readonly id = 'binance_futures';
  readonly label = 'Binance Futures';
  readonly live = true;
  private readonly cache: GapCache;
  constructor(private readonly opts: { fetchImpl?: FetchLike; timeoutMs?: number; now?: () => number; sleep?: (ms: number) => Promise<void>; minGapMs?: number } = {}) {
    this.cache = new GapCache(opts.minGapMs ?? 1_000, () => this.now);
  }
  private get now() { return this.opts.now?.() ?? Date.now(); }

  async fetch(sources: readonly string[]): Promise<ProviderQuote[]> {
    const want = [...new Set(sources)].filter((s) => SOURCE_SYMBOL.test(s)).sort();
    if (!want.length) return [];
    const cached = this.cache.hit(want);
    if (cached) return cached;
    const body = await getJson(`https://${BINANCE_FUTURES_HOST}/fapi/v1/ticker/bookTicker`, { method: 'GET', headers: { accept: 'application/json' } }, this.opts, 'Binance Futures');
    if (!Array.isArray(body)) throw new ProviderHttpError(502);
    const asked = new Set(want), seen = new Set<string>(), now = this.now, out: ProviderQuote[] = [];
    for (const r of body.slice(0, 2_000)) {
      if (!r || typeof r !== 'object') continue;
      const { symbol, bidPrice, askPrice, time } = r as Record<string, unknown>;
      if (typeof symbol !== 'string' || !asked.has(symbol) || seen.has(symbol)) continue; // only what we asked for
      if (typeof bidPrice !== 'string' || typeof askPrice !== 'string' || !DECIMAL.test(bidPrice) || !DECIMAL.test(askPrice)) continue;
      // The book's own time, so a halted contract shows as stale. Never in the future.
      const ts = typeof time === 'number' && Number.isFinite(time) && time > 0 ? Math.min(time, now) : now;
      seen.add(symbol);
      out.push({ source: symbol, bid: bidPrice, ask: askPrice, ts });
    }
    this.cache.put(want, out);
    return out;
  }
}

/* ---------------------------------- Hyperliquid ---------------------------------- */
export const HYPERLIQUID_HOST = 'api.hyperliquid.xyz';
const HL_DEX = 'xyz';
const HL_MAX = 20;
export class HyperliquidProvider implements PriceProvider {
  readonly id = 'hyperliquid';
  readonly label = 'Hyperliquid';
  readonly live = true;
  private readonly cache: GapCache;
  constructor(private readonly opts: { fetchImpl?: FetchLike; timeoutMs?: number; now?: () => number; sleep?: (ms: number) => Promise<void>; minGapMs?: number } = {}) {
    this.cache = new GapCache(opts.minGapMs ?? 1_000, () => this.now);
  }
  private get now() { return this.opts.now?.() ?? Date.now(); }

  async fetch(sources: readonly string[]): Promise<ProviderQuote[]> {
    const want = [...new Set(sources)].filter((s) => SOURCE_SYMBOL.test(s)).sort().slice(0, HL_MAX);
    if (!want.length) return [];
    const cached = this.cache.hit(want);
    if (cached) return cached;
    const got = await Promise.allSettled(want.map((s) => this.book(s)));
    const out = got.flatMap((g) => (g.status === 'fulfilled' && g.value ? [g.value] : []));
    // One unknown coin does not blank the others; if every one failed, the feed is down.
    if (!out.length) { const f = got.find((g) => g.status === 'rejected'); if (f) throw (f as PromiseRejectedResult).reason; }
    this.cache.put(want, out);
    return out;
  }

  private async book(source: string): Promise<ProviderQuote | null> {
    const coin = `${HL_DEX}:${source}`;
    const body = await getJson(`https://${HYPERLIQUID_HOST}/info`, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify({ type: 'l2Book', coin }) }, this.opts, 'Hyperliquid');
    if (!body || typeof body !== 'object') return null;
    const b = body as { coin?: unknown; time?: unknown; levels?: unknown };
    if (b.coin !== coin || !Array.isArray(b.levels) || b.levels.length !== 2) return null; // only the coin we asked for
    const top = (side: unknown): string | null => {
      const l = Array.isArray(side) ? (side[0] as { px?: unknown } | undefined) : undefined;
      return l && typeof l.px === 'string' && DECIMAL.test(l.px) ? l.px : null;
    };
    const bid = top(b.levels[0]), ask = top(b.levels[1]);
    if (!bid || !ask) return null;
    const now = this.now;
    const ts = typeof b.time === 'number' && Number.isFinite(b.time) && b.time > 0 ? Math.min(b.time, now) : now;
    return { source, bid, ask, ts };
  }
}

/* ---------------------------------- TraderMade ---------------------------------- */
export const TRADERMADE_HOST = 'marketdata.tradermade.com';
const TM_CHUNK = 10;
/** A JSON number as a plain decimal string ("1.0845"), or null (exponent form, negative, not finite). */
function numText(v: unknown): string | null {
  if (typeof v === 'string') return DECIMAL.test(v) ? v : null;
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return null;
  const t = String(v);
  return DECIMAL.test(t) ? t : null;
}

export class TraderMadeProvider implements PriceProvider {
  readonly id = 'tradermade';
  readonly label = 'TraderMade';
  readonly live = true;
  private last = new Map<string, ProviderQuote>();
  private lastAt = -Infinity;
  private lastKey = '';
  constructor(private readonly opts: { apiKey: string; fetchImpl?: FetchLike; timeoutMs?: number; now?: () => number; sleep?: (ms: number) => Promise<void>; minGapMs?: number }) {
    if (typeof opts.apiKey !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(opts.apiKey)) throw new Error('TRADERMADE_API_KEY is not a valid key');
  }
  private get now() { return this.opts.now?.() ?? Date.now(); }

  async fetch(sources: readonly string[]): Promise<ProviderQuote[]> {
    const want = [...new Set(sources)].filter((s) => SOURCE_SYMBOL.test(s)).sort();
    if (!want.length) return [];
    const key = want.join(',');
    if (key === this.lastKey && this.now - this.lastAt < (this.opts.minGapMs ?? 1_000)) return want.flatMap((s) => this.last.get(s) ?? []);
    const out: ProviderQuote[] = [];
    for (let i = 0; i < want.length; i += TM_CHUNK) out.push(...(await this.request(want.slice(i, i + TM_CHUNK))));
    this.last = new Map(out.map((q) => [q.source, q]));
    this.lastAt = this.now; this.lastKey = key;
    return out;
  }

  private async request(symbols: string[]): Promise<ProviderQuote[]> {
    const url = `https://${TRADERMADE_HOST}/api/v1/live?currency=${symbols.join(',')}&api_key=${encodeURIComponent(this.opts.apiKey)}`;
    const doFetch = this.opts.fetchImpl ?? ((u: string, init: RequestInit) => fetch(u, init));
    let lastErr: Error = new Error('TraderMade did not answer');
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt) await (this.opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(250);
      let res: Response; let text: string;
      try {
        res = await doFetch(url, { method: 'GET', redirect: 'error', headers: { accept: 'application/json' }, signal: AbortSignal.timeout(this.opts.timeoutMs ?? 4_000) });
        text = await res.text();
      } catch (e) {
        // Never pass the underlying error on: some runtimes put the request URL (and so the key) in it.
        lastErr = new Error(e instanceof Error && e.name === 'TimeoutError' ? 'TraderMade timed out' : 'TraderMade did not answer');
        continue;
      }
      if (text.length > MAX_BODY) throw new Error('provider answer too large');
      if (!res.ok) {
        const err = new ProviderHttpError(res.status);
        if (res.status < 500) throw err; // bad key, bad symbol, rate limit, weekend: retrying makes it worse
        lastErr = err; continue;
      }
      let body: unknown;
      try { body = JSON.parse(text); } catch { throw new Error('TraderMade answer is not JSON'); }
      const b = body as Record<string, unknown> | null;
      // TraderMade answers some errors (bad key, no data) with HTTP 200 and a message instead of quotes.
      if (!b || typeof b !== 'object' || !Array.isArray(b.quotes)) {
        const code = b && typeof b === 'object' && typeof b.error === 'number' && b.error >= 400 && b.error < 600 ? b.error : 502;
        throw new ProviderHttpError(code);
      }
      return this.parse(b.quotes, new Set(symbols));
    }
    throw lastErr;
  }

  private parse(rows: unknown[], asked: Set<string>): ProviderQuote[] {
    const now = this.now;
    const seen = new Set<string>();
    const out: ProviderQuote[] = [];
    for (const r of rows.slice(0, 50)) {
      if (!r || typeof r !== 'object') continue;
      const x = r as Record<string, unknown>;
      const source = typeof x.instrument === 'string' ? x.instrument
        : typeof x.base_currency === 'string' && typeof x.quote_currency === 'string' ? x.base_currency + x.quote_currency : null;
      if (!source || !asked.has(source) || seen.has(source)) continue; // never accept a symbol we did not ask for
      const bid = numText(x.bid), ask = numText(x.ask);
      if (!bid || !ask) continue;
      // The quote's own time (seconds), so a frozen market shows as stale. Never in the future.
      const t = typeof x.timestamp === 'number' && Number.isFinite(x.timestamp) && x.timestamp > 0 ? Math.floor(x.timestamp * 1000) : now;
      seen.add(source);
      out.push({ source, bid, ask, ts: Math.min(t, now) });
    }
    return out;
  }
}

/* ------------------------------------ Demo ------------------------------------ */
export type DemoMode = 'ok' | 'down' | 'slow' | 'frozen';
/** Starting prices for the demo walk (decimal strings). Unknown symbols start at 100. */
const DEMO_START: Record<string, string> = {
  EURUSD: '1.08450', GBPUSD: '1.27120', USDJPY: '151.230', XAUUSD: '2650.40', USOIL: '71.25', BTCUSD: '97123.00',
  BTCUSDT: '97123.00', ETHUSDT: '3400.00', EURUSDT: '1.08450', PAXGUSDT: '2650.40',
};

export class DemoProvider implements PriceProvider {
  readonly id = 'demo';
  readonly label = 'Demo (practice prices)';
  readonly live = false;
  private mids = new Map<string, bigint>(); // at 8 digits
  private step = 0;
  private frozenTs: number | null = null;
  constructor(private readonly opts: { seed?: string; now?: () => number; mode?: () => DemoMode; slowMs?: number } = {}) {}

  private rand(source: string): number {
    const h = createHash('sha256').update(`${this.opts.seed ?? 'helogen'}:${source}:${this.step}`).digest();
    return h.readUInt32BE(0) / 0xffffffff;
  }
  async fetch(sources: readonly string[]): Promise<ProviderQuote[]> {
    const mode = this.opts.mode?.() ?? 'ok';
    const now = this.opts.now?.() ?? Date.now();
    if (mode === 'down') throw new Error('demo feed down');
    if (mode === 'slow') await new Promise((r) => setTimeout(r, this.opts.slowMs ?? 5_000));
    if (mode === 'frozen') this.frozenTs ??= now; else { this.frozenTs = null; this.step++; }
    return [...new Set(sources)].filter((s) => SOURCE_SYMBOL.test(s)).map((s) => {
      let mid = this.mids.get(s) ?? toE8(DEMO_START[s] ?? '100');
      if (mode !== 'frozen') {
        const move = BigInt(Math.round((this.rand(s) - 0.5) * 2 * 6)) * mid / 100_000n; // up to ±0.006 % a tick
        mid = mid + move > 0n ? mid + move : mid;
        this.mids.set(s, mid);
      }
      const half = mid / 200_000n; // about 0.001 % each side
      return { source: s, bid: fromE8(mid - half), ask: fromE8(mid + half), ts: this.frozenTs ?? now };
    });
  }
}

function toE8(v: string): bigint {
  const [i, f = ''] = v.split('.') as [string, string?];
  return BigInt(i + f.padEnd(8, '0').slice(0, 8));
}
function fromE8(v: bigint): string {
  const s = v.toString().padStart(9, '0');
  return `${s.slice(0, -8)}.${s.slice(-8)}`;
}
