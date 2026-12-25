// Price bars for the web terminal chart (signed-in users only, never cached). Customer bid prices only: never the
// provider's price or the markup. Unknown or hidden symbols get 404. Default: one-minute bars, a day of them, saved by
// the trade worker (migration 0051) and joined with this process's own newest bars. With tf=60, 240 or 1440 the bars
// are grouped into 1 h, 4 h or 1 day by the database over the whole saved history (14 days), joined the same way.
import { combineBars, groupCandles } from '@helogen/market';
import { currentUser } from '@/lib/session';
import { market } from '@/lib/market';
import { barsSince, sinceParam, tfParam, HISTORY_MS, LONG_HISTORY_MS, MAX_BARS } from '@/lib/candles';

export async function GET(request: Request): Promise<Response> {
  const headers = { 'content-type': 'application/json', 'cache-control': 'no-store' };
  const user = await currentUser();
  if (!user) return new Response(JSON.stringify({ error: 'signed_out' }), { status: 401, headers });
  const params = new URL(request.url).searchParams;
  const symbol = params.get('symbol') ?? '';
  if (!/^[A-Z0-9.]{3,16}$/.test(symbol)) return new Response(JSON.stringify({ error: 'not_found' }), { status: 404, headers });
  try {
    const m = await market();
    const c = await m.feed.candles(symbol);
    if (!c) return new Response(JSON.stringify({ error: 'not_found' }), { status: 404, headers });
    // Optional `since` (a bar time in ms): only that bar and newer ones, so the terminal's 1.5 s refresh stays small.
    const asked = sinceParam(params.get('since'));
    const tf = tfParam(params.get('tf'));
    if (tf !== null) {
      // Longer frames: the database groups the saved minutes; this process's newest minutes finish the last group.
      const since = asked ?? Date.now() - LONG_HISTORY_MS;
      const ms = tf * 60_000;
      const mine = groupCandles(c.candles.filter((b) => b.t >= Math.floor(since / ms) * ms), tf);
      let stored: typeof mine = [];
      try { stored = m.bars ? await m.bars.grouped(symbol, c.digits, since, tf, MAX_BARS) : []; } catch { stored = []; }
      return new Response(JSON.stringify({ ...c, tf, candles: combineBars(stored, mine).slice(-MAX_BARS) }), { headers });
    }
    const mine = barsSince(c.candles, params.get('since'));
    const since = asked ?? Date.now() - HISTORY_MS;
    let stored: typeof mine = [];
    try { stored = m.bars ? await m.bars.recent(symbol, c.digits, since, MAX_BARS) : []; } catch { stored = []; } // history is a bonus: live bars still show
    return new Response(JSON.stringify({ ...c, tf: 1, candles: combineBars(stored, mine).slice(-MAX_BARS) }), { headers });
  } catch {
    return new Response(JSON.stringify({ error: 'down' }), { status: 503, headers });
  }
}
