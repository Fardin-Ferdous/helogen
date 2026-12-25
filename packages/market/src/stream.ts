/**
 * Live ticks for the keyless feeds (owner, 2026-12-14: "every candle live, from the real market").
 *
 *  - BinanceStream: Binance's public "book ticker" WebSocket (best bid / ask on every change), spot or USD-M futures.
 *    It wraps the REST provider of the same market: a symbol with no fresh tick (socket opening, reconnecting, a
 *    quiet symbol) is asked over REST, at most once a second, so prices never stop because the socket dropped.
 *  - OkxProvider: OKX public tickers (REST, no key), used only as the backup source.
 *  - WithBackup: asks the main source first; symbols it has no price for (or every symbol, when it fails) are asked
 *    from the backup, under the main source's symbol names, so the rest of the system never sees two sources.
 *
 * Safety (same rules as the other providers):
 *  - Fixed hosts only; nothing secret (public market data, no key).
 *  - Every message is size-capped and checked: only symbols we asked for, plain positive decimals, ask ≥ bid, the
 *    exchange's own time when it sends one (never in the future). Out-of-order ticks are dropped.
 *  - One socket per provider object; reconnects with backoff (1 s doubling to 30 s); a socket that is silent for 20 s
 *    is dropped and opened again; Binance closes every socket after 24 h, which is handled the same way.
 *  - fetch() never waits on the socket. A tick older than `freshMs` is not used; the REST answer is used instead.
 *    A quiet symbol (no change) on a healthy socket keeps its last tick for up to a minute: the stream would have
 *    sent any change.
 */
import { DECIMAL } from './price.ts';
import { ProviderHttpError, SOURCE_SYMBOL, type PriceProvider, type ProviderQuote } from './providers.ts';
import type { WsLike } from './twelvedata.ts';

export type PlainWsFactory = (url: string) => WsLike;
const defaultWs: PlainWsFactory = (url) => {
  const W = (globalThis as { WebSocket?: new (u: string) => WsLike }).WebSocket;
  if (!W) throw new Error('WebSocket is not available in this runtime');
  return new W(url);
};

const MAX_MESSAGE = 16 * 1024;
const MAX_STREAMS = 200;
/** How long a quiet symbol on a healthy socket keeps its last tick as its price (ms). */
const QUIET_MS = 60_000;
/** Binance's market-data socket hosts (spot: the market-data-only host; futures: the public host, two paths). */
export const BINANCE_STREAM_URLS = {
  spot: ['wss://data-stream.binance.vision/stream'],
  futures: ['wss://fstream.binance.com/public/stream', 'wss://fstream.binance.com/stream'],
} as const;

const dec = (v: unknown): string | null => (typeof v === 'string' && DECIMAL.test(v) && Number(v) > 0 ? v : null);
/** a < b for two plain decimals, without floating point. */
export function decLess(a: string, b: string): boolean {
  const [ai, af = ''] = a.split('.'); const [bi, bf = ''] = b.split('.');
  const n = Math.max(af.length, bf.length);
  return BigInt(ai + af.padEnd(n, '0')) < BigInt(bi + bf.padEnd(n, '0'));
}

export class BinanceStream implements PriceProvider {
  readonly live = true;
  get id() { return this.rest.id; }
  get label() { return this.rest.label; }
  private ws: WsLike | null = null;
  private open = false;
  private closed = false;
  private backoff = 1_000;
  private retryAt = 0;
  private lastHeard = 0;
  private openedAt = 0;
  private urlIdx = 0;
  private streamed = '';
  private wanted = new Set<string>();
  private ticks = new Map<string, ProviderQuote>();
  private restAt = -Infinity;
  private restLast = new Map<string, ProviderQuote>();

  constructor(private readonly rest: PriceProvider, private readonly opts: {
    market: 'spot' | 'futures'; ws?: PlainWsFactory; now?: () => number;
    /** A tick older than this is not used (ms). */ freshMs?: number;
    /** Smallest gap between REST calls (ms). */ restGapMs?: number;
  }) {}
  private get now() { return this.opts.now?.() ?? Date.now(); }

  async fetch(sources: readonly string[]): Promise<ProviderQuote[]> {
    if (this.closed) throw new Error(`${this.label} is closed`);
    const want = [...new Set(sources)].filter((s) => SOURCE_SYMBOL.test(s)).sort().slice(0, MAX_STREAMS);
    if (!want.length) return [];
    this.wanted = new Set(want);
    this.connect();
    const now = this.now, fresh = this.opts.freshMs ?? 3_000;
    const out = new Map<string, ProviderQuote>();
    // The book ticker stream sends a symbol only when its best bid or ask changes. While the socket is healthy (heard
    // within `fresh`), a quiet symbol's last tick is still its price, confirmed as of the last message, for up to
    // QUIET_MS; after that (a market that may have stopped) the REST answer decides.
    const healthy = this.open && now - this.lastHeard <= fresh;
    for (const s of want) {
      const q = this.ticks.get(s);
      if (!q) continue;
      const ts = healthy && now - q.ts <= QUIET_MS ? Math.max(q.ts, this.lastHeard) : q.ts;
      if (now - ts <= fresh) out.set(s, { ...q, ts });
    }
    const missing = want.filter((s) => !out.has(s));
    if (missing.length) {
      // REST for what the socket has not brought (yet), at most once per gap; between calls the last answer is used.
      if (now - this.restAt >= (this.opts.restGapMs ?? 1_000)) {
        this.restAt = now;
        try {
          for (const q of await this.rest.fetch(missing)) this.restLast.set(q.source, q);
        } catch (e) {
          if (!out.size) throw e; // nothing at all: the feed (and its backup) must know
        }
      }
      for (const s of missing) { const q = this.restLast.get(s); if (q) out.set(s, q); }
    }
    return [...out.values()].map((q) => ({ ...q, ts: Math.min(q.ts, now) }));
  }

  close(): void { this.closed = true; this.drop(); this.rest.close?.(); }

  private connect(): void {
    const now = this.now;
    // A socket that has not opened within 5 s is given up (Binance's handshake sometimes hangs) and the next address is tried.
    const names = [...this.wanted].map((s) => `${s.toLowerCase()}@bookTicker`).join('/');
    // A new symbol list needs a new socket (the list is in the address); a silent socket is dead.
    if (this.ws && (names !== this.streamed || (this.open && now - this.lastHeard > 20_000) || (!this.open && now - this.openedAt > 5_000))) {
      const silent = names === this.streamed;
      this.drop();
      if (silent) { this.later(); this.retryAt = Math.min(this.retryAt, now + 1_000); } // a hung handshake: retry soon
    }
    if (this.ws || this.closed || now < this.retryAt || !names) return;
    const urls = BINANCE_STREAM_URLS[this.opts.market];
    const url = `${urls[this.urlIdx % urls.length]}?streams=${names}`;
    let ws: WsLike;
    try { ws = (this.opts.ws ?? defaultWs)(url); } catch { this.later(); return; }
    this.ws = ws; this.streamed = names; this.openedAt = now; this.lastHeard = now;
    ws.onopen = () => { if (this.ws === ws) { this.open = true; this.backoff = 1_000; this.lastHeard = this.now; } };
    ws.onmessage = (ev) => { if (this.ws === ws) this.onMessage(ev.data); };
    ws.onclose = () => { if (this.ws === ws) { this.drop(); this.later(); } };
    ws.onerror = () => { /* the close event follows */ };
  }

  private later(): void {
    this.retryAt = this.now + this.backoff;
    this.backoff = Math.min(this.backoff * 2, 30_000);
    this.urlIdx++; // futures: try the other path next time
  }

  private drop(): void {
    const ws = this.ws;
    this.ws = null; this.open = false; this.streamed = '';
    if (ws) { ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null; try { ws.close(); } catch { /* already closed */ } }
  }

  private onMessage(data: unknown): void {
    if (typeof data !== 'string' || data.length > MAX_MESSAGE) return;
    this.lastHeard = this.now;
    let m: unknown;
    try { m = JSON.parse(data); } catch { return; }
    const d = m && typeof m === 'object' ? (m as { data?: unknown }).data : null;
    if (!d || typeof d !== 'object') return;
    const x = d as Record<string, unknown>;
    if (typeof x.s !== 'string' || !this.wanted.has(x.s)) return; // never accept a symbol we did not ask for
    const bid = dec(x.b), ask = dec(x.a);
    if (!bid || !ask || decLess(ask, bid)) return;
    const now = this.now;
    const t = typeof x.T === 'number' ? x.T : typeof x.E === 'number' ? x.E : null;
    const ts = t !== null && Number.isFinite(t) && t > 0 ? Math.min(t, now) : now;
    const prev = this.ticks.get(x.s);
    if (prev && ts < prev.ts) return;
    this.ticks.set(x.s, { source: x.s, bid, ask, ts });
  }
}

/* ---------------------------------- OKX (backup) ---------------------------------- */
export const OKX_HOST = 'www.okx.com';
type FetchLike = (url: string, init: RequestInit) => Promise<Response>;
const OKX_ID = /^[A-Z0-9]{1,15}-[A-Z0-9]{2,6}(-SWAP)?$/;
const MAX_BODY = 1024 * 1024;

/** OKX public tickers. Source symbols are OKX instrument ids ("BTC-USDT", "XAU-USDT-SWAP"). */
export class OkxProvider implements PriceProvider {
  readonly id = 'okx';
  readonly label = 'OKX';
  readonly live = true;
  private at = new Map<string, number>();
  private last = new Map<string, ProviderQuote>();
  constructor(private readonly opts: { fetchImpl?: FetchLike; timeoutMs?: number; now?: () => number; minGapMs?: number } = {}) {}
  private get now() { return this.opts.now?.() ?? Date.now(); }

  async fetch(sources: readonly string[]): Promise<ProviderQuote[]> {
    const want = [...new Set(sources)].filter((s) => OKX_ID.test(s));
    if (!want.length) return [];
    const kinds = [...new Set(want.map((s) => (s.endsWith('-SWAP') ? 'SWAP' : 'SPOT')))];
    let failed: unknown = null;
    await Promise.all(kinds.map(async (k) => {
      if (this.now - (this.at.get(k) ?? -Infinity) < (this.opts.minGapMs ?? 1_000)) return;
      this.at.set(k, this.now);
      try { for (const q of await this.tickers(k, new Set(want))) this.last.set(q.source, q); } catch (e) { failed = e; }
    }));
    const out = want.flatMap((s) => this.last.get(s) ?? []);
    if (!out.length && failed) throw failed;
    return out;
  }

  private async tickers(kind: string, asked: Set<string>): Promise<ProviderQuote[]> {
    const doFetch = this.opts.fetchImpl ?? ((u: string, i: RequestInit) => fetch(u, i));
    const res = await doFetch(`https://${OKX_HOST}/api/v5/market/tickers?instType=${kind}`, { method: 'GET', redirect: 'error', headers: { accept: 'application/json' }, signal: AbortSignal.timeout(this.opts.timeoutMs ?? 4_000) });
    const text = await res.text();
    if (text.length > MAX_BODY) throw new Error('provider answer too large');
    if (!res.ok) throw new ProviderHttpError(res.status);
    let body: unknown;
    try { body = JSON.parse(text); } catch { throw new Error('OKX answer is not JSON'); }
    const b = body as { code?: unknown; data?: unknown };
    if (b.code !== '0' || !Array.isArray(b.data)) throw new ProviderHttpError(502);
    const now = this.now, out: ProviderQuote[] = [];
    for (const r of b.data.slice(0, 3_000)) {
      if (!r || typeof r !== 'object') continue;
      const { instId, bidPx, askPx, ts } = r as Record<string, unknown>;
      if (typeof instId !== 'string' || !asked.has(instId)) continue;
      const bid = dec(bidPx), ask = dec(askPx);
      if (!bid || !ask || decLess(ask, bid)) continue;
      const t = typeof ts === 'string' && /^\d{10,14}$/.test(ts) ? Number(ts) : now;
      out.push({ source: instId, bid, ask, ts: Math.min(t, now) });
    }
    return out;
  }
}

/** Binance source symbol → the same market on OKX (spot pair, or the USDT swap for futures), or null. */
const OKX_ALIAS: Record<string, string> = { COPPER: 'XCU', NATGAS: 'NG' };
export function okxSource(market: 'spot' | 'futures', source: string): string | null {
  if (!SOURCE_SYMBOL.test(source)) return null;
  for (const q of ['USDT', 'BTC'] as const) {
    if (source.length > q.length && source.endsWith(q)) {
      const base = source.slice(0, -q.length);
      if (market === 'futures') return q === 'USDT' ? `${OKX_ALIAS[base] ?? base}-USDT-SWAP` : null;
      return base === 'EUR' ? null : `${base}-${q}`; // OKX has no EUR/USDT pair
    }
  }
  return null;
}

/** Main source first; the backup fills in what the main source has no price for. */
export class WithBackup implements PriceProvider {
  readonly live = true;
  get id() { return this.main.id; }
  get label() { return this.main.label; }
  /** When the backup last answered for at least one symbol (staff health). */
  backupUsedAt: number | null = null;
  constructor(private readonly main: PriceProvider, private readonly backup: PriceProvider, private readonly map: (source: string) => string | null, private readonly now: () => number = Date.now) {}

  async fetch(sources: readonly string[]): Promise<ProviderQuote[]> {
    let got: ProviderQuote[] = [];
    let err: unknown = null;
    try { got = await this.main.fetch(sources); } catch (e) { err = e; }
    const have = new Set(got.map((q) => q.source));
    const pairs = [...new Set(sources)].filter((s) => !have.has(s)).flatMap((s) => { const b = this.map(s); return b ? [[s, b] as const] : []; });
    if (pairs.length) {
      try {
        const byBackup = new Map(pairs.map(([s, b]) => [b, s]));
        const extra = (await this.backup.fetch([...byBackup.keys()])).flatMap((q) => { const s = byBackup.get(q.source); return s ? [{ ...q, source: s }] : []; });
        if (extra.length) { this.backupUsedAt = this.now(); got = [...got, ...extra]; }
      } catch { /* the backup is down too: the main error (if any) is what counts */ }
    }
    if (!got.length && err) throw err;
    return got;
  }
  close(): void { this.main.close?.(); this.backup.close?.(); }
}
