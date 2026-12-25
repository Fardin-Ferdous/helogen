// Every home page market with its latest price (public, no sign-in): the market picker and market cards read this.
// Data only (names, prices, times, source); no account data, nothing written. Rate-limited per address.
import { RateLimiter } from '@helogen/identity';
import { lookFlags } from '@/lib/look';
import { publicMarkets } from '@/lib/public-markets';
import { requestContext } from '@/lib/session';
import { deps } from '@/lib/deps';

const LIMIT = { name: 'public-markets', max: 120, windowMs: 60_000 } as const;
const headers = { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };

export async function GET(): Promise<Response> {
  if (!lookFlags().isOn('home.live_markets')) return new Response(JSON.stringify({ error: 'not_found' }), { status: 404, headers });
  const ctx = await requestContext();
  if (!(await new RateLimiter((await deps()).store).hit(LIMIT, ctx.ip ?? ctx.deviceId ?? 'unknown')).allowed) {
    return new Response(JSON.stringify({ error: 'slow_down' }), { status: 429, headers: { ...headers, 'retry-after': '30' } });
  }
  try {
    return new Response(JSON.stringify({ at: Date.now(), markets: await publicMarkets().list() }), { headers });
  } catch {
    return new Response(JSON.stringify({ error: 'down' }), { status: 503, headers });
  }
}
