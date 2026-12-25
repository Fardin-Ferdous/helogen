/**
 * Twelve Data live prices (owner, 2026-12-14: one paid feed for every market: forex, metals, energy, indices, stocks,
 * crypto). Streaming over Twelve Data's WebSocket (wss://ws.twelvedata.com/v1/quotes/price), because polling the REST
 * API would spend a credit per symbol per call and its REST answers carry no bid / ask.
 *
 * Safety (same rules as the other providers, plus the ones a long-lived socket needs):
 *  - One fixed host. The key goes in the X-TD-APIKEY header, never in an error, a log or the staff page.
 *  - One connection per provider object; `close()` ends it (the runtime calls it when the key changes or is removed).
 *    Twelve Data allows 3 connections per key, so the client site and the staff site use 2.
 *  - Reconnects with backoff (1 s doubling to 60 s); a heartbeat every 10 s; a connection that stays silent for 30 s is
 *    dropped and opened again.
 *  - Every message is size-capped and checked: only symbols we asked for, plain positive decimals, ask ≥ bid, the
 *    quote's own time (never in the future). Where Twelve Data sends no bid / ask (stocks, some indices) the last price
 *    is used for both; the Markets settings add the spread (markup / minimum spread).
 *  - Symbols Twelve Data refuses are not asked for again for 10 minutes (each subscribe costs a credit).
 *  - fetch() never waits on the network: it answers from the last prices received. A quote older than the feed's
 *    stale limit is shown as stale by the feed, so a frozen or closed market never looks live.
 */
import { DECIMAL } from './price.ts';
import type { PriceProvider, ProviderQuote } from './providers.ts';

export const TWELVEDATA_WS = 'wss://ws.twelvedata.com/v1/quotes/price';
export const TWELVEDATA_KEY = /^[A-Za-z0-9]{16,64}$/;
const MAX_MESSAGE = 64 * 1024;
const MAX_SYMBOLS = 500;
const FAIL_MS = 10 * 60_000;

/** The part of the WebSocket API we use (Node 22's global WebSocket, or a fake in tests). */
export interface WsLike {
  readonly readyState: number;
  send(data: string): void;
  close(): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}
export type WsFactory = (url: string, headers: Record<string, string>) => WsLike;

const defaultWs: WsFactory = (url, headers) => {
  const W = (globalThis as { WebSocket?: new (u: string, o?: unknown) => WsLike }).WebSocket;
  if (!W) throw new Error('WebSocket is not available in this runtime');
  // Node's WebSocket (undici) takes headers in its second argument; the key never goes in the URL.
  return new W(url, { headers });
};

/** Our source symbol (letters and digits only, as stored in Markets) → Twelve Data's ("EURUSD" → "EUR/USD"). */
const QUOTE_CODES = ['USDT', 'USD', 'EUR', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD', 'NZD', 'BTC', 'ETH', 'SGD', 'HKD', 'ZAR', 'TRY', 'MXN', 'NOK', 'SEK', 'PLN', 'CNH'];
export function twelveSymbol(source: string): string | null {
  if (!/^[A-Z0-9]{1,20}$/.test(source)) return null;
  for (const q of QUOTE_CODES) {
    if (source.length > q.length && source.endsWith(q)) {
      const base = source.slice(0, -q.length);
      if (/^[A-Z]{3,5}$/.test(base)) return `${base}/${q}`;
    }
  }
  return source; // stocks (AAPL) and indices (SPX) as they are
}

function num(v: unknown): string | null {
  const t = typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) && v > 0 ? String(v) : '';
  return DECIMAL.test(t) && Number(t) > 0 ? t : null;
}
/** Decimal strings compared without floating point surprises (both already passed DECIMAL). */
function lessThan(a: string, b: string): boolean {
  const [ai, af = ''] = a.split('.'); const [bi, bf = ''] = b.split('.');
  const n = Math.max(af.length, bf.length);
  return BigInt(ai + af.padEnd(n, '0')) < BigInt(bi + bf.padEnd(n, '0'));
}

export class TwelveDataProvider implements PriceProvider {
  readonly id = 'twelvedata';
  readonly label = 'Twelve Data';
  readonly live = true;
  private ws: WsLike | null = null;
  private open = false;
  private closed = false;
  private backoff = 1_000;
  private retryAt = 0;
  private lastHeard = 0;
  private connectedAt = 0;
  private beat: ReturnType<typeof setInterval> | null = null;
  /** Twelve Data symbol → our source symbol. */
  private wanted = new Map<string, string>();
  private subscribed = new Set<string>();
  private failed = new Map<string, number>();
  private quotes = new Map<string, ProviderQuote>();

  constructor(private readonly opts: { apiKey: string; ws?: WsFactory; now?: () => number; timers?: boolean }) {
    if (typeof opts.apiKey !== 'string' || !TWELVEDATA_KEY.test(opts.apiKey)) throw new Error('TWELVEDATA_API_KEY is not a valid key');
  }
  private get now() { return this.opts.now?.() ?? Date.now(); }

  async fetch(sources: readonly string[]): Promise<ProviderQuote[]> {
    if (this.closed) throw new Error('Twelve Data is closed');
    const now = this.now;
    for (const s of new Set(sources)) {
      if (this.wanted.size >= MAX_SYMBOLS) break;
      const td = twelveSymbol(s);
      if (td && !this.wanted.has(td)) this.wanted.set(td, s);
    }
    this.connect();
    this.subscribeMissing();
    const out = [...new Set(sources)].flatMap((s) => this.quotes.get(s) ?? []);
    // While a first connection is being opened (up to 15 s) there is simply no price yet; after that, say why.
    if (!out.length && !this.open && !(this.ws && now - this.connectedAt < 15_000)) throw new Error('Twelve Data is not connected');
    return out.map((q) => ({ ...q, ts: Math.min(q.ts, now) }));
  }

  /** Ends the connection for good (key changed or removed). */
  close(): void {
    this.closed = true;
    this.drop();
  }

  private connect(): void {
    const now = this.now;
    // A connection that has heard nothing (not even a heartbeat answer) for 30 s is dead: open a new one.
    if (this.ws && this.open && now - this.lastHeard > 30_000) this.drop();
    if (this.ws || this.closed || now < this.retryAt) return;
    let ws: WsLike;
    try {
      ws = (this.opts.ws ?? defaultWs)(TWELVEDATA_WS, { 'X-TD-APIKEY': this.opts.apiKey });
    } catch {
      this.later();
      return;
    }
    this.ws = ws;
    this.lastHeard = now; this.connectedAt = now;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.open = true; this.backoff = 1_000; this.lastHeard = this.now;
      this.subscribed.clear();
      this.subscribeMissing();
      if (this.opts.timers !== false) this.beat = setInterval(() => this.send({ action: 'heartbeat' }), 10_000);
    };
    ws.onmessage = (ev) => { if (this.ws === ws) this.onMessage(ev.data); };
    ws.onclose = () => { if (this.ws === ws) { this.drop(); this.later(); } };
    ws.onerror = () => { /* the close event follows; the error itself may carry the URL or headers, so it is dropped */ };
  }

  private later(): void {
    this.retryAt = this.now + this.backoff;
    this.backoff = Math.min(this.backoff * 2, 60_000);
  }

  private drop(): void {
    if (this.beat) clearInterval(this.beat);
    this.beat = null;
    const ws = this.ws;
    this.ws = null; this.open = false;
    this.subscribed.clear();
    if (ws) { ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null; try { ws.close(); } catch { /* already closed */ } }
  }

  private send(msg: unknown): void {
    if (!this.ws || !this.open) return;
    try { this.ws.send(JSON.stringify(msg)); } catch { /* the close event will reconnect */ }
  }

  private subscribeMissing(): void {
    if (!this.open) return;
    const now = this.now;
    const add = [...this.wanted.keys()].filter((s) => !this.subscribed.has(s) && (this.failed.get(s) ?? 0) <= now);
    if (!add.length) return;
    for (const s of add) this.subscribed.add(s);
    this.send({ action: 'subscribe', params: { symbols: add.join(',') } });
  }

  private onMessage(data: unknown): void {
    if (typeof data !== 'string' || data.length > MAX_MESSAGE) return;
    this.lastHeard = this.now;
    let m: unknown;
    try { m = JSON.parse(data); } catch { return; }
    if (!m || typeof m !== 'object') return;
    const x = m as Record<string, unknown>;
    if (x.event === 'subscribe-status' && Array.isArray(x.fails)) {
      for (const f of x.fails.slice(0, MAX_SYMBOLS)) {
        const s = f && typeof f === 'object' && typeof (f as Record<string, unknown>).symbol === 'string' ? (f as Record<string, string>).symbol : null;
        if (s && this.wanted.has(s)) { this.failed.set(s, this.now + FAIL_MS); this.subscribed.delete(s); }
      }
      return;
    }
    if (x.event !== 'price' || typeof x.symbol !== 'string') return;
    const source = this.wanted.get(x.symbol);
    if (!source) return; // never accept a symbol we did not ask for
    const price = num(x.price);
    const bid = num(x.bid) ?? price, ask = num(x.ask) ?? price;
    if (!bid || !ask || lessThan(ask, bid)) return;
    const now = this.now;
    const ts = typeof x.timestamp === 'number' && Number.isFinite(x.timestamp) && x.timestamp > 0 ? Math.min(Math.floor(x.timestamp * 1000), now) : now;
    const prev = this.quotes.get(source);
    if (prev && ts < prev.ts) return; // out of order: keep the newer one
    this.quotes.set(source, { source, bid, ask, ts });
  }
}
