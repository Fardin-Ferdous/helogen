// Prices for signed-in users. GET only, never cached. Polled by the Markets panel.
// Live prices only (Admin CMS settings, markup applied). The markets.live_prices flag turns them off: then no prices.
// Customers get customer prices only: never the provider's prices, the markup, or where a price comes from.
import { currentUser } from '@/lib/session';
import { market } from '@/lib/market';
import { controls } from '@/lib/controls';

export async function GET(): Promise<Response> {
  const headers = { 'content-type': 'application/json', 'cache-control': 'no-store' };
  const user = await currentUser();
  if (!user) return new Response(JSON.stringify({ error: 'signed_out' }), { status: 401, headers });
  try {
    const live = controls().flags.isOn('markets.live_prices', { subjectId: user.user.id });
    if (!live) return new Response(JSON.stringify({ status: 'down', tradingPaused: true, quotes: [], asOf: null }), { status: 200, headers });
    return new Response(JSON.stringify(await (await market()).feed.snapshot()), { headers });
  } catch {
    return new Response(JSON.stringify({ status: 'down', tradingPaused: true, quotes: [], asOf: null }), { status: 200, headers });
  }
}
