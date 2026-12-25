/**
 * Price providers whose keys and addresses come from the Admin portal's API integrations page at run time
 * (owner, 2026-12-12). A key added there is used within seconds, with no restart; a provider switched off or
 * without a key answers "not connected" (the feed's circuit breaker treats that like any provider error).
 */
import { createHash } from 'node:crypto';
import { BinanceProvider, BinanceFuturesProvider, HyperliquidProvider, TraderMadeProvider, type PriceProvider, type ProviderQuote } from './providers.ts';
import { TwelveDataProvider } from './twelvedata.ts';
import { BinanceStream, OkxProvider, WithBackup, okxSource } from './stream.ts';

/** What the integrations store hands out (from @helogen/config IntegrationStore). */
export interface IntegrationReader { get(slot: string): Promise<{ on: boolean; values: Record<string, string> }> }

export class SwitchableProvider implements PriceProvider {
  private cur: PriceProvider | null = null;
  private sig = '';
  constructor(readonly id: string, readonly label: string, private readonly resolve: () => Promise<{ sig: string; make: () => PriceProvider } | null>, readonly live = true) {}
  async fetch(sources: readonly string[]): Promise<ProviderQuote[]> {
    const r = await this.resolve();
    if (!r) { this.cur?.close?.(); this.cur = null; this.sig = ''; throw new Error(`${this.label} is not connected`); }
    if (!this.cur || r.sig !== this.sig) { this.cur?.close?.(); this.cur = r.make(); this.sig = r.sig; }
    return this.cur.fetch(sources);
  }
}

const sigOf = (v: Record<string, string>) => createHash('sha256').update(JSON.stringify(Object.entries(v).sort())).digest('hex');
function fromSlot(store: IntegrationReader, slot: string, make: (v: Record<string, string>) => PriceProvider) {
  return async () => {
    const a = await store.get(slot);
    return a.on ? { sig: sigOf(a.values), make: () => make(a.values) } : null;
  };
}

/** Binance, Binance Futures, Hyperliquid (free), TraderMade and Twelve Data (key), each read from the integrations store. */
export function runtimePriceProviders(store: IntegrationReader, opts: { traderMadeMinGapMs?: number; streaming?: boolean } = {}): PriceProvider[] {
  // Live ticks (owner, 2026-12-14): Binance's WebSocket with its REST answer underneath, and OKX as the backup for
  // every symbol OKX also lists. Shorter timeouts so main + backup fit inside the feed's 9-second breaker.
  const live = (rest: PriceProvider, market: 'spot' | 'futures') => opts.streaming === false ? rest
    : new WithBackup(new BinanceStream(rest, { market }), new OkxProvider({ timeoutMs: 3_000 }), (s) => okxSource(market, s));
  return [
    new SwitchableProvider('binance', 'Binance', fromSlot(store, 'binance', (v) => live(new BinanceProvider({ baseUrl: v.apiUrl, timeoutMs: 2_000 }), 'spot'))),
    new SwitchableProvider('binance_futures', 'Binance Futures', fromSlot(store, 'binance_futures', () => live(new BinanceFuturesProvider({ timeoutMs: 2_000 }), 'futures'))),
    new SwitchableProvider('hyperliquid', 'Hyperliquid', fromSlot(store, 'hyperliquid', () => new HyperliquidProvider())),
    new SwitchableProvider('tradermade', 'TraderMade', fromSlot(store, 'tradermade', (v) => new TraderMadeProvider({ apiKey: v.apiKey!, minGapMs: opts.traderMadeMinGapMs }))),
    // Streaming: one WebSocket per site, kept open between ticks; replaced (and closed) when the key changes.
    new SwitchableProvider('twelvedata', 'Twelve Data', fromSlot(store, 'twelvedata', (v) => new TwelveDataProvider({ apiKey: v.apiKey! }))),
  ];
}
