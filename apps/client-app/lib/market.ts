// Live prices for this server process (Phase 10 step 5): Admin CMS market settings + price providers.
// Real market prices only (Binance ticks over WebSocket with OKX as backup; TraderMade/Twelve Data when a key is set). Refreshed every 250 ms (local ticks; REST at most once a second). No practice/random prices: a symbol without a live source is
// not shown.
import { MarketConfigService, MarketFeed, BarStore, runtimePriceProviders } from '@helogen/market';
import { deps } from './deps';
import { env } from './env';
import { integrations } from './integrations';

const g = globalThis as typeof globalThis & { __helogenMarket11?: Promise<{ config: MarketConfigService; feed: MarketFeed; bars: BarStore | null }> };

export function market(): Promise<{ config: MarketConfigService; feed: MarketFeed; bars: BarStore | null }> {
  return (g.__helogenMarket11 ??= (async () => {
    const d = await deps();
    // Keyless live sources: Binance (crypto, EURUSD), Binance Futures (gold, silver, oil), Hyperliquid (GBP, JPY), and
    // TraderMade once its key is set. Keys and addresses come from the API integrations page (or the environment).
    const providers = runtimePriceProviders(await integrations(), { traderMadeMinGapMs: env.TRADERMADE_MIN_GAP_MS });
    const config = new MarketConfigService({ query: d.query, providers: providers.map((p) => p.id) });
    // Chart history saved by the trade worker (migration 0051); without a database only this process's bars exist.
    return { config, feed: new MarketFeed({ config, providers, production: true, minIntervalMs: 250 }), bars: d.query ? new BarStore(d.query) : null };
  })());
}
