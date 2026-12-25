/**
 * Binance public candles ("klines") and 24-hour tickers for the home page crypto charts. Public market data, no key.
 * Same safety as the price provider: one allow-listed host (data-api.binance.vision, Binance's market-data-only
 * address), no redirects, 5-second timeout, one retry on network errors and 5xx, answers size-capped, every number
 * checked. Binance's own rules apply to showing this data in public (see the readiness page, "Paid price feed").
 *
 * GET /api/v3/klines?symbol&interval&limit → [[openTime, open, high, low, close, volume, closeTime, ...], ...]
 * GET /api/v3/ticker/24hr?symbols=[...]    → [{ symbol, lastPrice, priceChangePercent, closeTime, ... }]
 */
import { isBar, type Bar, type Timeframe } from './timeframes.ts';

export const KLINES_HOST = 'data-api.binance.vision';
const SYMBOL = /^[A-Z0-9]{4,20}$/;
const INTERVAL: Record<Timeframe, string> = { '1m': '1m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '1h', '4h': '4h', '1D': '1d', '1W': '1w', '1M': '1M' };
const MAX_BODY = 1024 * 1024;
type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export class KlinesError extends Error {
  constructor(readonly code: 'timeout' | 'down' | 'not_found' | 'rate_limited' | 'bad_answer' | 'paused') { super(`Binance: ${code}`); this.name = 'KlinesError'; }
}
export interface Ticker24h { symbol: string; last: number; changePct: number; t: number }

export class BinanceKlines {
  private failures = 0;
  private pausedUntil = 0;
  constructor(private readonly opts: { fetchImpl?: FetchLike; timeoutMs?: number; now?: () => number; sleep?: (ms: number) => Promise<void> } = {}) {}
  private get now() { return this.opts.now?.() ?? Date.now(); }

  /** The newest `limit` bars, oldest first (the last one is still forming). */
  async bars(symbol: string, tf: Timeframe, limit: number): Promise<Bar[]> {
    if (!SYMBOL.test(symbol)) throw new KlinesError('not_found');
    const rows = await this.get(`/api/v3/klines?symbol=${symbol}&interval=${INTERVAL[tf]}&limit=${Math.max(1, Math.min(1000, Math.floor(limit)))}`);
    if (!Array.isArray(rows)) throw new KlinesError('bad_answer');
    const out: Bar[] = [];
    for (const r of rows.slice(0, 1000)) {
      if (!Array.isArray(r) || r.length < 6) continue;
      const n = (v: unknown) => (typeof v === 'string' && /^\d+(\.\d+)?$/.test(v) ? Number(v) : NaN);
      const b: Bar = { t: typeof r[0] === 'number' && Number.isInteger(r[0]) ? r[0] : NaN, o: n(r[1]), h: n(r[2]), l: n(r[3]), c: n(r[4]), v: n(r[5]) };
      if (isBar(b) && b.t <= this.now + 60_000 && (!out.length || b.t > out[out.length - 1]!.t)) out.push(b);
    }
    return out;
  }

  /** Last price and 24-hour change for several symbols in one call. */
  async tickers(symbols: readonly string[]): Promise<Ticker24h[]> {
    const want = [...new Set(symbols)].filter((s) => SYMBOL.test(s));
    if (!want.length) return [];
    const rows = await this.get(`/api/v3/ticker/24hr?symbols=${encodeURIComponent(JSON.stringify(want))}`);
    if (!Array.isArray(rows)) throw new KlinesError('bad_answer');
    const asked = new Set(want);
    const out: Ticker24h[] = [];
    for (const r of rows.slice(0, 50)) {
      if (!r || typeof r !== 'object') continue;
      const x = r as Record<string, unknown>;
      const last = typeof x.lastPrice === 'string' && /^\d+(\.\d+)?$/.test(x.lastPrice) ? Number(x.lastPrice) : NaN;
      const pct = typeof x.priceChangePercent === 'string' && /^-?\d+(\.\d+)?$/.test(x.priceChangePercent) ? Number(x.priceChangePercent) : NaN;
      const t = typeof x.closeTime === 'number' && Number.isInteger(x.closeTime) ? Math.min(x.closeTime, this.now) : NaN;
      if (typeof x.symbol !== 'string' || !asked.has(x.symbol) || !(last > 0) || !Number.isFinite(pct) || !Number.isFinite(t)) continue;
      asked.delete(x.symbol);
      out.push({ symbol: x.symbol, last, changePct: pct, t });
    }
    return out;
  }

  private async get(path: string): Promise<unknown> {
    if (this.now < this.pausedUntil) throw new KlinesError('paused');
    const doFetch = this.opts.fetchImpl ?? ((u: string, init: RequestInit) => fetch(u, init));
    let last = new KlinesError('down');
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt) await (this.opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(300);
      let res: Response, text: string;
      try {
        res = await doFetch(`https://${KLINES_HOST}${path}`, { method: 'GET', redirect: 'error', headers: { accept: 'application/json' }, signal: AbortSignal.timeout(this.opts.timeoutMs ?? 5_000) });
        text = await res.text();
      } catch (e) {
        last = new KlinesError(e instanceof Error && e.name === 'TimeoutError' ? 'timeout' : 'down');
        continue;
      }
      if (text.length > MAX_BODY) throw this.fail(new KlinesError('bad_answer'));
      if (res.status >= 500) { last = new KlinesError('down'); continue; }
      if (res.status === 429 || res.status === 418) {
        const after = Number(res.headers.get('retry-after'));
        this.pausedUntil = this.now + (Number.isFinite(after) && after > 0 ? Math.min(after, 3_600) * 1000 : 60_000);
        throw new KlinesError('rate_limited');
      }
      if (!res.ok) throw new KlinesError(res.status === 400 || res.status === 404 ? 'not_found' : 'bad_answer');
      try { const body: unknown = JSON.parse(text); this.failures = 0; return body; } catch { throw this.fail(new KlinesError('bad_answer')); }
    }
    throw this.fail(last);
  }

  private fail(e: KlinesError): KlinesError {
    if (++this.failures >= 3) { this.pausedUntil = this.now + 30_000; this.failures = 0; }
    return e;
  }
}
