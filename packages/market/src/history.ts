/**
 * Chart history for the web terminal (owner's brief 2026-12-14, "Data and performance"): enough past bars for every
 * frame, page by page as the customer scrolls back.
 *
 * Source: the same keyless market-data services the live prices come from, so every default market has history
 * without a paid key:
 *   binance          GET  https://data-api.binance.vision/api/v3/klines  (spot, up to 1,000 bars a call)
 *   binance_futures  GET  https://fapi.binance.com/fapi/v1/klines        (metals and energy, up to 1,000 a call)
 *   hyperliquid      POST https://api.hyperliquid.xyz/info candleSnapshot (forex; the newest ~5,000 bars per frame)
 * Other providers (TraderMade, Twelve Data, SiftingIO) get none here: the route falls back to the saved bars.
 *
 * Their bars are trade prices. Each open, high, low and close is passed through the customer price rule with bid and
 * ask both at that price (customerPrice: rounded down, half the markup and of any missing minimum spread off), so old
 * bars sit where the live customer bid would have been for a zero-spread quote. No price is made up: a frame the
 * source has no bar for is simply missing, and frames the source does not have (45m, 2D, 3M …) are grouped from its
 * own shorter bars with the rules in frames.ts.
 *
 * Safety (CLAUDE.md 15): three allow-listed hosts, no redirects, 5-second timeout, one retry after 300 ms for network
 * errors and 5xx, a 30-second pause after three failures in a row per host (circuit breaker), a pause for as long as
 * the service asks on 429/418, answers capped at 2 MB, every number checked. Answers are cached: older pages for
 * 10 minutes (they do not change), the newest page for 3 seconds.
 */
import { customerPrice } from './price.ts';
import { BINANCE_FUTURES_HOST, HYPERLIQUID_HOST, SOURCE_SYMBOL } from './providers.ts';
import { KLINES_HOST } from './klines.ts';
import { MONTH, isFrame, isMonthFrame, frameStart, groupFrames, type FrameBar } from './frames.ts';

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;
export interface HistorySymbol { symbol: string; provider: string; sourceSymbol: string; digits: number; markupPoints: number; minSpreadPoints: number }
export interface HistoryPage { candles: Required<FrameBar>[]; more: boolean }

const MAX_BODY = 2 * 1024 * 1024;
const MIN = 60_000;
/** The source frames used, in minutes (months as 43,200 × k). Their 3-day bars start on another grid, so 2D and 3D are grouped from days. */
const NATIVE: Record<string, readonly number[]> = {
  binance: [1, 3, 5, 15, 30, 60, 120, 240, 360, 480, 720, 1_440, 10_080, MONTH],
  binance_futures: [1, 3, 5, 15, 30, 60, 120, 240, 360, 480, 720, 1_440, 10_080, MONTH],
  hyperliquid: [1, 3, 5, 15, 30, 60, 120, 240, 480, 720, 1_440, 10_080, MONTH],
};
const CODE: Record<number, string> = { 1: '1m', 3: '3m', 5: '5m', 15: '15m', 30: '30m', 60: '1h', 120: '2h', 240: '4h', 360: '6h', 480: '8h', 720: '12h', 1_440: '1d', 10_080: '1w', [MONTH]: '1M' };
const PER_CALL = 1_000;
const HOSTS = new Set([KLINES_HOST, BINANCE_FUTURES_HOST, HYPERLIQUID_HOST]);

export class HistoryError extends Error {
  constructor(readonly code: 'unsupported' | 'timeout' | 'down' | 'rate_limited' | 'bad_answer' | 'paused') { super(`history: ${code}`); this.name = 'HistoryError'; }
}

/** The source frame to ask for and how many of them make one bar of `tf`, or null when the service cannot give `tf`. */
export function historyPlan(provider: string, tf: number): { native: number; factor: number } | null {
  const list = NATIVE[provider];
  if (!list || !isFrame(tf)) return null;
  if (isMonthFrame(tf)) return list.includes(MONTH) ? { native: MONTH, factor: tf / MONTH } : null;
  if (tf % 10_080 === 0) return list.includes(10_080) ? { native: 10_080, factor: tf / 10_080 } : null;
  const fits = list.filter((n) => n < 10_080 && tf % n === 0);
  if (!fits.length) return null;
  const native = Math.max(...fits);
  return { native, factor: tf / native };
}

export class ChartHistory {
  private readonly cache = new Map<string, { at: number; ttl: number; page: HistoryPage }>();
  private readonly hosts = new Map<string, { fails: number; pausedUntil: number }>();
  constructor(private readonly opts: { fetchImpl?: FetchLike; timeoutMs?: number; now?: () => number; sleep?: (ms: number) => Promise<void> } = {}) {}
  private get now() { return this.opts.now?.() ?? Date.now(); }

  supports(provider: string, tf: number): boolean { return historyPlan(provider, tf) !== null; }

  /**
   * Up to `limit` bars of `tf` that start before `before` (or the newest ones when `before` is null), oldest first, in
   * customer points. `more` is false once the service has nothing older.
   */
  async page(s: HistorySymbol, tf: number, before: number | null, limit: number): Promise<HistoryPage> {
    const plan = historyPlan(s.provider, tf);
    if (!plan || !SOURCE_SYMBOL.test(s.sourceSymbol)) throw new HistoryError('unsupported');
    const want = Math.max(1, Math.min(1_000, Math.floor(limit)));
    const end = before !== null && Number.isSafeInteger(before) && before > 0 ? Math.min(before, this.now + 86_400_000) : null;
    const key = `${s.provider}|${s.sourceSymbol}|${s.digits}|${s.markupPoints}|${s.minSpreadPoints}|${tf}|${end ?? 'now'}|${want}`;
    const hit = this.cache.get(key);
    if (hit && this.now - hit.at < hit.ttl) return hit.page;

    // Whole source bars for `want` bars, plus one bar's worth so the oldest (possibly cut) bar can be dropped.
    const nativeCount = Math.min(PER_CALL, (want + 1) * plan.factor);
    const rows = await this.fetchNative(s, plan.native, end === null ? null : end - 1, nativeCount);
    const conv = this.toCustomer(rows, s);
    const full = rows.length >= nativeCount;
    let grouped = plan.factor === 1 ? conv : groupFrames(conv, tf) as Required<FrameBar>[];
    if (end !== null) grouped = grouped.filter((b) => b.t < end);
    // A full answer may start in the middle of a bar: drop that first bar (the next page brings it whole).
    if (plan.factor > 1 && full && grouped.length > 1) grouped = grouped.slice(1);
    const page: HistoryPage = { candles: grouped.slice(-want), more: full || (s.provider === 'hyperliquid' && rows.length > 0) };
    this.put(key, page, end === null ? 3_000 : 600_000);
    return page;
  }

  private put(key: string, page: HistoryPage, ttl: number) {
    if (this.cache.size >= 500) { const first = this.cache.keys().next().value; if (first !== undefined) this.cache.delete(first); }
    this.cache.set(key, { at: this.now, ttl, page });
  }

  /** Source bars as decimal strings, oldest first, all ending at or before `endMs` (null: the newest). */
  private async fetchNative(s: HistorySymbol, native: number, endMs: number | null, count: number): Promise<{ t: number; o: string; h: string; l: string; c: string; v: number }[]> {
    const code = CODE[native];
    if (!code) throw new HistoryError('unsupported');
    if (s.provider === 'hyperliquid') {
      // Asked by time span: three times the span of `count` bars, so a weekend gap still fills the page.
      const end = endMs ?? this.now;
      const span = (isMonthFrame(native) ? 31 * 1_440 : native) * MIN * count * 3;
      const body = await this.get(HYPERLIQUID_HOST, '/info', { type: 'candleSnapshot', req: { coin: `xyz:${s.sourceSymbol}`, interval: code, startTime: Math.max(0, end - span), endTime: end } });
      if (!Array.isArray(body)) throw new HistoryError('bad_answer');
      const out: { t: number; o: string; h: string; l: string; c: string; v: number }[] = [];
      for (const r of body.slice(-5_000)) {
        if (!r || typeof r !== 'object') continue;
        const x = r as Record<string, unknown>;
        if (x.s !== `xyz:${s.sourceSymbol}` || typeof x.t !== 'number') continue;
        const row = this.row(x.t, x.o, x.h, x.l, x.c, x.v, native, endMs);
        if (row && (!out.length || row.t > out[out.length - 1]!.t)) out.push(row);
      }
      return out.slice(-count);
    }
    const host = s.provider === 'binance_futures' ? BINANCE_FUTURES_HOST : KLINES_HOST;
    const path = s.provider === 'binance_futures' ? '/fapi/v1/klines' : '/api/v3/klines';
    const q = `?symbol=${s.sourceSymbol}&interval=${code}&limit=${count}${endMs !== null ? `&endTime=${Math.max(0, Math.floor(endMs))}` : ''}`;
    const body = await this.get(host, path + q, null);
    if (!Array.isArray(body)) throw new HistoryError('bad_answer');
    const out: { t: number; o: string; h: string; l: string; c: string; v: number }[] = [];
    for (const r of body.slice(-PER_CALL)) {
      if (!Array.isArray(r) || r.length < 6) continue;
      const row = this.row(r[0], r[1], r[2], r[3], r[4], r[5], native, endMs);
      if (row && (!out.length || row.t > out[out.length - 1]!.t)) out.push(row);
    }
    return out;
  }

  /** One source bar, checked: an integer bar start on the frame's grid, plain decimals, low ≤ open/close ≤ high. */
  private row(t: unknown, o: unknown, h: unknown, l: unknown, c: unknown, v: unknown, native: number, endMs: number | null) {
    const dec = (x: unknown) => (typeof x === 'string' && /^\d{1,12}(\.\d{1,12})?$/.test(x) ? x : null);
    const [O, H, L, C] = [dec(o), dec(h), dec(l), dec(c)];
    if (typeof t !== 'number' || !Number.isSafeInteger(t) || t <= 0 || !O || !H || !L || !C) return null;
    if (frameStart(native, t) !== t) return null;
    if (t > this.now + MIN || (endMs !== null && t > endMs)) return null;
    const [o2, h2, l2, c2] = [Number(O), Number(H), Number(L), Number(C)];
    if (!(l2 > 0) || l2 > Math.min(o2, c2) || h2 < Math.max(o2, c2)) return null;
    const vol = typeof v === 'string' && /^\d{1,15}(\.\d{1,12})?$/.test(v) ? Number(v) : 0;
    return { t, o: O, h: H, l: L, c: C, v: vol };
  }

  /** Decimal strings → customer points (the bid of a zero-spread quote at that price). Bars that fail are dropped. */
  private toCustomer(rows: readonly { t: number; o: string; h: string; l: string; c: string; v: number }[], s: HistorySymbol): Required<FrameBar>[] {
    const out: Required<FrameBar>[] = [];
    const cp = (x: string) => customerPrice(x, x, s)?.bid ?? null;
    for (const r of rows) {
      const [o, h, l, c] = [cp(r.o), cp(r.h), cp(r.l), cp(r.c)];
      if (o === null || h === null || l === null || c === null || l <= 0) continue;
      out.push({ t: r.t, o, h: Math.max(h, o, c), l: Math.min(l, o, c), c, v: r.v });
    }
    return out;
  }

  private async get(host: string, path: string, post: unknown): Promise<unknown> {
    if (!HOSTS.has(host)) throw new HistoryError('unsupported');
    const st = this.hosts.get(host) ?? { fails: 0, pausedUntil: 0 };
    this.hosts.set(host, st);
    if (this.now < st.pausedUntil) throw new HistoryError('paused');
    const doFetch = this.opts.fetchImpl ?? ((u: string, init: RequestInit) => fetch(u, init));
    const init: RequestInit = post === null
      ? { method: 'GET', headers: { accept: 'application/json' } }
      : { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify(post) };
    let last = new HistoryError('down');
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt) await (this.opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(300);
      let res: Response, text: string;
      try {
        res = await doFetch(`https://${host}${path}`, { ...init, redirect: 'error', signal: AbortSignal.timeout(this.opts.timeoutMs ?? 5_000) });
        text = await res.text();
      } catch (e) {
        last = new HistoryError(e instanceof Error && e.name === 'TimeoutError' ? 'timeout' : 'down');
        continue;
      }
      if (text.length > MAX_BODY) throw this.fail(st, new HistoryError('bad_answer'));
      if (res.status === 429 || res.status === 418) {
        const after = Number(res.headers.get('retry-after'));
        st.pausedUntil = this.now + (Number.isFinite(after) && after > 0 ? Math.min(after, 3_600) * 1000 : 60_000);
        throw new HistoryError('rate_limited');
      }
      if (res.status >= 500) { last = new HistoryError('down'); continue; }
      if (!res.ok) throw new HistoryError('bad_answer');
      try { const body: unknown = JSON.parse(text); st.fails = 0; return body; } catch { throw this.fail(st, new HistoryError('bad_answer')); }
    }
    throw this.fail(st, last);
  }

  private fail(st: { fails: number; pausedUntil: number }, e: HistoryError): HistoryError {
    if (++st.fails >= 3) { st.pausedUntil = this.now + 30_000; st.fails = 0; }
    return e;
  }
}
