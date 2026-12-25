// One home page chart (public, no sign-in): candles for a listed market and time frame, plus the price line and the
// feed state. `since` (a bar time in ms) returns only that bar and newer ones, so the page's refresh stays small.
// Only symbols on the home page list and the nine time frames are accepted; anything else is 404.
import { RateLimiter } from '@helogen/identity';
import { lookFlags } from '@/lib/look';
import { publicMarkets } from '@/lib/public-markets';
import { parseChartQuery } from '@/lib/public-catalog';
import { requestContext } from '@/lib/session';
import { deps } from '@/lib/deps';

const LIMIT = { name: 'public-chart', max: 180, windowMs: 60_000 } as const;
const headers = { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
const out = (body: unknown, status = 200, extra: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { ...headers, ...extra } });

export async function GET(request: Request): Promise<Response> {
  if (!lookFlags().isOn('home.live_markets')) return out({ error: 'not_found' }, 404);
  const q = parseChartQuery(new URL(request.url).searchParams);
  if (!q.ok) return out({ error: q.error }, q.status);
  const ctx = await requestContext();
  if (!(await new RateLimiter((await deps()).store).hit(LIMIT, ctx.ip ?? ctx.deviceId ?? 'unknown')).allowed) return out({ error: 'slow_down' }, 429, { 'retry-after': '30' });
  try {
    const c = await publicMarkets().chart(q.symbol, q.tf, q.since);
    return c ? out(c) : out({ error: 'not_found' }, 404);
  } catch {
    return out({ error: 'down' }, 503);
  }
}
