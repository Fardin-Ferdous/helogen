import 'server-only';
// Chart history for the web terminal (owner's brief 2026-12-14): one cache and circuit breaker per server process.
import { ChartHistory } from '@helogen/market';
import { RateLimiter } from '@helogen/identity';
import { deps } from './deps';

const g = globalThis as typeof globalThis & { __helogenHistory1?: Promise<{ history: ChartHistory; limiter: RateLimiter }> };
export function chartHistory(): Promise<{ history: ChartHistory; limiter: RateLimiter }> {
  return (g.__helogenHistory1 ??= (async () => ({ history: new ChartHistory(), limiter: new RateLimiter((await deps()).store) }))());
}
/** Pages a person may ask for: plenty for fast scrolling back, too few to hammer the price services. */
export const HISTORY_LIMIT = { name: 'chart_history', max: 120, windowMs: 60_000 } as const;
