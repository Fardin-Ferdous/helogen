/**
 * SiftingIO market data (owner, 2026-12-12): forex, metals, energy and US stocks for the public home page charts.
 * Facts from SiftingIO's own OpenAPI 3.1 and AsyncAPI 3.0 files (sifting.io/openapi.yaml, sifting.io/asyncapi.yaml),
 * checked against live answers on 2026-12-12:
 *  - REST https://api.sifting.io, key in the X-API-Key header (never in the address, so it is never in a log line).
 *    GET /v1/hist/{venue}/{symbol}/bars?start&end&interval&order&limit (gzip required) → { data: [{t,o,h,l,c,v}], meta }.
 *    GET /v1/last/quote/{venue}/{symbol} → { s, b, B, a, A, t } (prices as text, t in ms).
 *    Answers carry X-Quota-Remaining / X-Quota-Limit (calls this month) and X-Ratelimit-* headers.
 *  - Stream wss://stream.sifting.io/ws/v1: first message {op:"auth",key}, answer {f:"ack",op:"auth",tier,max_conn,
 *    max_subs}; then {op:"subscribe",product,symbols}; prices arrive as {f:"tick",s,b,a,p,t}. {op:"ping"} every 60 s
 *    (idle connections close after 90 s).
 *  - The free plan (seen on 2026-12-12): 10,000 REST calls a month, 1 stream connection, 5 symbols on it.
 *
 * Safety (CLAUDE.md #4, #5, #15): fixed hosts, no redirects, 6-second timeout, one retry with backoff on network errors
 * and 5xx, a circuit breaker, answers size-capped and every number checked. A call budget spreads the month's calls
 * evenly and keeps a reserve. Errors carry a short code, never the key, the address or the provider's text.
 */
import { isBar, type Bar } from './timeframes.ts';

export const SIFTING_REST_HOST = 'api.sifting.io';
export const SIFTING_WS_URL = 'wss://stream.sifting.io/ws/v1';
export type SiftingVenue = 'forex' | 'commodities' | 'stocks' | 'crypto';
/** The stream's name for each venue. */
export const SIFTING_PRODUCT: Record<SiftingVenue, string> = { forex: 'fx', commodities: 'com', stocks: 'us', crypto: 'cex' };
export const SIFTING_KEY = /^sft_[A-Za-z0-9_-]{16,128}$/;
const SYMBOL = /^[A-Z0-9]{1,16}$/;
const MAX_BODY = 1024 * 1024;

export type SiftingErrorCode = 'budget' | 'paused' | 'timeout' | 'down' | 'not_found' | 'not_in_plan' | 'bad_key' | 'rate_limited' | 'bad_answer' | 'no_data';
export class SiftingError extends Error {
  constructor(readonly code: SiftingErrorCode, readonly earliest?: number) { super(`SiftingIO: ${code}`); this.name = 'SiftingError'; }
}

/* --------------------------------- Call budget --------------------------------- */
/**
 * Spreads the month's calls: tokens refill at (calls left ÷ time left in the month), up to `burst`. "low" calls (list
 * prices) wait until the bucket is at least half full, so chart history always has room. The provider's own count
 * (X-Quota-Remaining) replaces the guess after every answer.
 */
export class CallBudget {
  private tokens: number;
  private at: number;
  private remaining: number;
  private lastCall = -Infinity;
  constructor(private readonly opts: { monthly: number; burst?: number; minGapMs?: number; now?: () => number }) {
    this.remaining = opts.monthly;
    this.tokens = this.burst;
    this.at = this.now;
  }
  private get now() { return this.opts.now?.() ?? Date.now(); }
  private get burst() { return this.opts.burst ?? 30; }
  private refill() {
    const now = this.now;
    const d = new Date(now);
    const left = Math.max(3_600_000, Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) - now);
    const keep = Math.min(200, this.opts.monthly * 0.02); // a reserve for the last days of the month
    const rate = Math.max(0, this.remaining - keep) / left; // tokens per ms
    this.tokens = Math.min(this.burst, this.tokens + (now - this.at) * rate);
    this.at = now;
  }
  /** Takes one call if allowed now. */
  take(priority: 'high' | 'low'): boolean {
    this.refill();
    const now = this.now;
    if (now - this.lastCall < (this.opts.minGapMs ?? 1_000)) return false;
    const floor = priority === 'low' ? this.burst / 2 : 0;
    if (this.tokens - 1 < floor || this.remaining <= 0) return false;
    this.tokens -= 1; this.remaining -= 1; this.lastCall = now;
    return true;
  }
  /** The provider's count of calls left this month (from X-Quota-Remaining). */
  report(remaining: number): void { if (Number.isFinite(remaining) && remaining >= 0) this.remaining = remaining; }
  get left(): number { return this.remaining; }
}

/* ---------------------------------- REST ---------------------------------- */
type FetchLike = (url: string, init: RequestInit) => Promise<Response>;
const num = (v: unknown): number | null => {
  const n = typeof v === 'string' && /^\d+(\.\d+)?$/.test(v) ? Number(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};

export interface SiftingQuote { symbol: string; bid: number; ask: number; t: number }

export class SiftingRest {
  private failures = 0;
  private pausedUntil = 0;
  private readonly notInPlan = new Map<SiftingVenue, number>(); // venue → until
  constructor(private readonly opts: { apiKey: string; budget: CallBudget; fetchImpl?: FetchLike; timeoutMs?: number; now?: () => number; sleep?: (ms: number) => Promise<void> }) {
    if (typeof opts.apiKey !== 'string' || !SIFTING_KEY.test(opts.apiKey)) throw new SiftingError('bad_key');
  }
  private get now() { return this.opts.now?.() ?? Date.now(); }
  /** Calls left this month, as SiftingIO last reported it. */
  get callsLeft(): number { return this.opts.budget.left; }

  /** Bars, oldest first. `order: 'desc'` (forex and commodities only) gets the newest `limit` bars after `start`. */
  async bars(venue: SiftingVenue, symbol: string, q: { interval: '1m' | '5m' | '15m' | '30m' | '1h' | '1d' | '1w' | '1mo'; start: number; limit: number; order?: 'asc' | 'desc'; priority?: 'high' | 'low' }): Promise<Bar[]> {
    if (!SYMBOL.test(symbol)) throw new SiftingError('not_found');
    const p = new URLSearchParams({ start: new Date(q.start).toISOString().replace(/\.\d{3}Z$/, 'Z'), interval: q.interval, limit: String(Math.max(1, Math.min(2000, Math.floor(q.limit)))) });
    if (q.order === 'desc') p.set('order', 'desc');
    const body = await this.get(venue, `/v1/hist/${venue}/${symbol}/bars?${p}`, q.priority ?? 'high');
    const rows = body && typeof body === 'object' && Array.isArray((body as { data?: unknown }).data) ? (body as { data: unknown[] }).data : null;
    if (!rows) throw new SiftingError('bad_answer');
    const out: Bar[] = [];
    for (const r of rows.slice(0, 2000)) {
      if (!r || typeof r !== 'object') continue;
      const x = r as Record<string, unknown>;
      const b: Bar = { t: typeof x.t === 'number' && Number.isInteger(x.t) ? x.t : NaN, o: num(x.o) ?? NaN, h: num(x.h) ?? NaN, l: num(x.l) ?? NaN, c: num(x.c) ?? NaN, v: typeof x.v === 'number' && x.v >= 0 ? x.v : 0 };
      if (isBar(b) && b.t <= this.now + 60_000) out.push(b); // a bar from the future or with broken numbers is dropped
    }
    out.sort((a, b) => a.t - b.t);
    return out.filter((b, i) => i === 0 || b.t !== out[i - 1]!.t);
  }

  async quote(venue: SiftingVenue, symbol: string, priority: 'high' | 'low' = 'low'): Promise<SiftingQuote> {
    if (!SYMBOL.test(symbol)) throw new SiftingError('not_found');
    const x = await this.get(venue, `/v1/last/quote/${venue}/${symbol}`, priority) as Record<string, unknown> | null;
    const bid = num(x?.b), ask = num(x?.a), t = typeof x?.t === 'number' && Number.isInteger(x.t) && x.t > 0 ? Math.min(x.t, this.now) : null;
    if (!x || x.s !== symbol || bid === null || ask === null || t === null || ask < bid) throw new SiftingError('bad_answer');
    return { symbol, bid, ask, t };
  }

  private async get(venue: SiftingVenue, path: string, priority: 'high' | 'low'): Promise<unknown> {
    const now = this.now;
    if (now < this.pausedUntil) throw new SiftingError('paused');
    if ((this.notInPlan.get(venue) ?? 0) > now) throw new SiftingError('not_in_plan');
    if (!this.opts.budget.take(priority)) throw new SiftingError('budget');
    const doFetch = this.opts.fetchImpl ?? ((u: string, init: RequestInit) => fetch(u, init));
    let last: SiftingError = new SiftingError('down');
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt) await (this.opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(400);
      let res: Response, text: string;
      try {
        res = await doFetch(`https://${SIFTING_REST_HOST}${path}`, {
          method: 'GET', redirect: 'error',
          headers: { 'x-api-key': this.opts.apiKey, accept: 'application/json', 'accept-encoding': 'gzip' },
          signal: AbortSignal.timeout(this.opts.timeoutMs ?? 6_000),
        });
        text = await res.text();
      } catch (e) {
        last = new SiftingError(e instanceof Error && e.name === 'TimeoutError' ? 'timeout' : 'down');
        continue; // never pass the runtime's error on (it can hold the request)
      }
      const left = Number(res.headers.get('x-quota-remaining'));
      if (res.headers.has('x-quota-remaining')) this.opts.budget.report(left);
      if (text.length > MAX_BODY) throw this.fail(new SiftingError('bad_answer'));
      if (res.status >= 500) { last = new SiftingError('down'); continue; }
      let body: unknown;
      try { body = JSON.parse(text); } catch { body = null; }
      if (res.ok) {
        if (body === null) throw this.fail(new SiftingError('bad_answer'));
        this.failures = 0;
        return body;
      }
      // 4xx: never retried (a bad key or a rate limit only gets worse)
      if (res.status === 401) { this.pausedUntil = this.now + 10 * 60_000; throw new SiftingError('bad_key'); }
      if (res.status === 403) { this.notInPlan.set(venue, this.now + 60 * 60_000); throw new SiftingError('not_in_plan'); }
      if (res.status === 429) {
        const after = Number(res.headers.get('retry-after'));
        this.pausedUntil = this.now + (Number.isFinite(after) && after > 0 ? Math.min(after, 3_600) * 1000 : 60_000);
        throw new SiftingError('rate_limited');
      }
      if (res.status === 422) {
        const e = body && typeof body === 'object' ? (body as Record<string, unknown>).earliest : undefined;
        const at = typeof e === 'string' ? Date.parse(e) : typeof e === 'number' ? e : NaN;
        throw new SiftingError('no_data', Number.isFinite(at) ? at : undefined);
      }
      if (res.status === 404) throw new SiftingError('not_found');
      throw new SiftingError('bad_answer');
    }
    throw this.fail(last);
  }

  private fail(e: SiftingError): SiftingError {
    if (++this.failures >= 3) { this.pausedUntil = this.now + 60_000; this.failures = 0; }
    return e;
  }
}

/* --------------------------------- Stream --------------------------------- */
/** The parts of a WebSocket used here (Node 22's built-in WebSocket fits; tests pass a fake). */
export interface WsLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}
export type WsFactory = (url: string) => WsLike;
export interface SiftingTick { symbol: string; venue: SiftingVenue; bid: number | null; ask: number | null; price: number; t: number; at: number }

/**
 * One stream connection for this server process. Symbols are asked for with `want()`; the stream keeps the most
 * recently asked ones subscribed, up to the plan's limit (max_subs from the auth answer). A symbol asked for in the
 * last 30 seconds is never pushed out for another, so busy charts do not flicker between live and delayed.
 * Reconnects with growing pauses (2 s to 2 min); closes itself when nothing was asked for 15 minutes.
 */
export class SiftingStream {
  private ws: WsLike | null = null;
  private authed = false;
  private maxSubs = 5;
  private readonly wanted = new Map<string, { venue: SiftingVenue; asked: number }>();
  private readonly subs = new Map<string, SiftingVenue>(); // subscribed symbol → venue
  private readonly last = new Map<string, SiftingTick>();
  private readonly listeners = new Set<(t: SiftingTick) => void>();
  private backoff = 2_000;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private authTimer: ReturnType<typeof setTimeout> | null = null;
  private openedAt = 0;
  private stopped = false;
  /** Short reason for the last failure (no provider text). */
  lastError: string | null = null;
  constructor(private readonly opts: { apiKey: string; ws?: WsFactory; now?: () => number; onLog?: (m: string) => void }) {
    if (typeof opts.apiKey !== 'string' || !SIFTING_KEY.test(opts.apiKey)) throw new SiftingError('bad_key');
  }
  private get now() { return this.opts.now?.() ?? Date.now(); }

  /** Ask for live prices of a symbol (keeps it subscribed while it is asked for). */
  want(venue: SiftingVenue, symbol: string): void {
    if (this.stopped || !SYMBOL.test(symbol)) return;
    this.wanted.set(symbol, { venue, asked: this.now });
    if (!this.ws) this.connect();
    else if (this.authed) this.sync();
  }
  /** The newest price seen for a symbol (any age; callers judge freshness by `t` and `at`). */
  tick(symbol: string): SiftingTick | null { return this.last.get(symbol) ?? null; }
  /** Is the symbol on the stream right now? */
  live(symbol: string): boolean { return this.authed && this.subs.has(symbol); }
  onTick(fn: (t: SiftingTick) => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  stop(): void {
    this.stopped = true;
    this.clearTimers();
    try { this.ws?.close(1000); } catch { /* closing anyway */ }
    this.ws = null; this.authed = false; this.subs.clear();
  }

  private clearTimers() {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.authTimer) clearTimeout(this.authTimer);
    this.retryTimer = this.pingTimer = this.authTimer = null;
  }

  private connect() {
    if (this.stopped || this.ws || this.retryTimer) return;
    const make = this.opts.ws ?? ((url: string) => {
      const W = (globalThis as unknown as { WebSocket?: new (u: string) => WsLike }).WebSocket;
      if (!W) throw new Error('no WebSocket in this runtime');
      return new W(url);
    });
    let ws: WsLike;
    try { ws = make(SIFTING_WS_URL); } catch { this.lastError = 'no_websocket'; return; }
    this.ws = ws; this.authed = false; this.subs.clear();
    ws.onopen = () => {
      ws.send(JSON.stringify({ op: 'auth', key: this.opts.apiKey }));
      this.authTimer = setTimeout(() => { this.lastError = 'auth_timeout'; try { ws.close(4000); } catch { /* */ } }, 6_000);
    };
    ws.onmessage = (ev) => this.onMessage(ws, ev.data);
    ws.onerror = () => { this.lastError = 'stream_error'; };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null; this.authed = false; this.subs.clear();
      this.clearTimers();
      if (this.stopped) return;
      if (this.openedAt && this.now - this.openedAt > 60_000) this.backoff = 2_000; // it had been working
      this.openedAt = 0;
      if (!this.busy()) return; // nobody is looking: reconnect on the next want()
      const wait = Math.round(this.backoff * (0.8 + Math.random() * 0.4));
      this.backoff = Math.min(120_000, this.backoff * 2);
      this.retryTimer = setTimeout(() => { this.retryTimer = null; this.connect(); }, wait);
    };
  }

  private busy() {
    const cutoff = this.now - 15 * 60_000;
    for (const [s, w] of this.wanted) if (w.asked < cutoff) this.wanted.delete(s);
    return this.wanted.size > 0;
  }

  private onMessage(ws: WsLike, data: unknown) {
    if (typeof data !== 'string' || data.length > 64 * 1024) return;
    let m: Record<string, unknown>;
    try { const j: unknown = JSON.parse(data); if (!j || typeof j !== 'object') return; m = j as Record<string, unknown>; } catch { return; }
    if (m.f === 'ack' && m.op === 'auth') {
      if (this.authTimer) { clearTimeout(this.authTimer); this.authTimer = null; }
      this.authed = true; this.openedAt = this.now; this.lastError = null;
      const max = Number(m.max_subs);
      this.maxSubs = Number.isInteger(max) && max > 0 && max <= 500 ? max : 5;
      this.pingTimer = setInterval(() => {
        if (!this.busy()) { try { ws.close(1000); } catch { /* */ } return; }
        try { ws.send(JSON.stringify({ op: 'ping' })); } catch { /* the close handler reconnects */ }
      }, 60_000);
      this.sync();
      return;
    }
    if (m.f === 'tick') {
      const s = typeof m.s === 'string' ? m.s : '';
      const w = this.wanted.get(s);
      if (!w || !this.subs.has(s)) return; // only symbols we asked for
      const price = num(m.p) ?? null;
      const bid = num(m.b), ask = num(m.a);
      const t = typeof m.t === 'number' && Number.isInteger(m.t) && m.t > 0 ? Math.min(m.t, this.now) : null;
      const px = price ?? (bid !== null && ask !== null ? (bid + ask) / 2 : null);
      if (px === null || t === null || (bid !== null && ask !== null && ask < bid)) return;
      const prev = this.last.get(s);
      if (prev && t < prev.t) return; // never go back in time
      const tick: SiftingTick = { symbol: s, venue: w.venue, bid, ask, price: px, t, at: this.now };
      this.last.set(s, tick);
      for (const fn of this.listeners) { try { fn(tick); } catch { /* a listener's bug must not stop the stream */ } }
      return;
    }
    if (m.f === 'error') {
      this.lastError = typeof m.code === 'string' && /^[a-z_]{1,40}$/.test(m.code) ? m.code : 'provider_error';
      this.opts.onLog?.(`[siftingio] stream said ${this.lastError}`);
    }
  }

  /** Subscribes the most recently asked symbols, up to the plan's limit. */
  private sync() {
    const ws = this.ws;
    if (!ws || !this.authed) return;
    this.busy();
    const order = [...this.wanted.entries()].sort((a, b) => b[1].asked - a[1].asked);
    const keep = new Set(order.slice(0, this.maxSubs).map(([s]) => s));
    const recent = this.now - 30_000;
    // Leave a recently asked subscription alone even if newer asks outnumber the plan's limit.
    for (const s of this.subs.keys()) if (!keep.has(s) && (this.wanted.get(s)?.asked ?? 0) >= recent) keep.add(s);
    while (keep.size > this.maxSubs) {
      const drop = [...keep].filter((s) => !this.subs.has(s)).pop();
      if (!drop) break;
      keep.delete(drop);
    }
    const send = (op: 'subscribe' | 'unsubscribe', list: string[]) => {
      const byProduct = new Map<string, string[]>();
      for (const s of list) {
        const v = this.subs.get(s) ?? this.wanted.get(s)?.venue;
        if (!v) continue;
        const p = SIFTING_PRODUCT[v];
        byProduct.set(p, [...(byProduct.get(p) ?? []), s]);
      }
      for (const [product, symbols] of byProduct) { try { ws.send(JSON.stringify({ op, product, symbols })); } catch { /* reconnect will redo it */ } }
    };
    const drop = [...this.subs.keys()].filter((s) => !keep.has(s));
    const add = [...keep].filter((s) => !this.subs.has(s));
    if (drop.length) { send('unsubscribe', drop); for (const s of drop) this.subs.delete(s); }
    if (add.length) { send('subscribe', add); for (const s of add) this.subs.set(s, this.wanted.get(s)!.venue); }
  }
}
