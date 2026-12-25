// Chart history for the web terminal (owner's brief 2026-12-14, "Data and performance"). Signed-in users only, never
// cached by the browser. GET ?symbol=BTCUSD&tf=60[&before=<bar start ms>][&limit=500] → up to `limit` bars of `tf`
// minutes that start before `before` (the newest when left out), oldest first, in customer points, and `more`: false
// once there is nothing older. Bars come from the price source's own history (customer price rule applied, see
// @helogen/market history.ts); for a source without history, or while it is down, from the saved customer-bid bars
// (14 days, migration 0051) and this process's newest bars. Unknown or hidden symbols get 404.
import { combineBars, frameStart, groupFrames, isFrame, HistoryError } from '@helogen/market';
import { currentUser } from '@/lib/session';
import { market } from '@/lib/market';
import { chartHistory, HISTORY_LIMIT } from '@/lib/chart-history';

const SAVED_MS = 14 * 86_400_000;

export async function GET(request: Request): Promise<Response> {
  const headers = { 'content-type': 'application/json', 'cache-control': 'no-store' };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
  const me = await currentUser();
  if (!me) return json({ error: 'signed_out' }, 401);
  const p = new URL(request.url).searchParams;
  const symbol = p.get('symbol') ?? '';
  const tf = Number(p.get('tf'));
  const beforeRaw = p.get('before');
  const before = beforeRaw === null ? null : Number(beforeRaw);
  const limit = p.get('limit') === null ? 500 : Number(p.get('limit'));
  if (!/^[A-Z0-9.]{3,16}$/.test(symbol)) return json({ error: 'not_found' }, 404);
  if (!isFrame(tf) || (before !== null && !(Number.isSafeInteger(before) && before > 0)) || !(Number.isInteger(limit) && limit >= 1 && limit <= 1_000)) return json({ error: 'bad_request' }, 400);
  try {
    const { history, limiter } = await chartHistory();
    const rl = await limiter.hit(HISTORY_LIMIT, me.user.id);
    if (!rl.allowed) return new Response(JSON.stringify({ error: 'rate_limited' }), { status: 429, headers: { ...headers, 'retry-after': String(Math.ceil(rl.retryAfterMs / 1000)) } });
    const m = await market();
    const st = await m.config.state();
    const s = st.symbols.find((x) => x.symbol === symbol && x.enabled);
    if (!s) return json({ error: 'not_found' }, 404);
    if (history.supports(s.provider, tf)) {
      try {
        const page = await history.page(s, tf, before, limit);
        return json({ symbol: s.symbol, digits: s.digits, tf, candles: page.candles, more: page.more, source: 'history' });
      } catch (e) {
        if (!(e instanceof HistoryError)) throw e; // a source failure falls back to the saved bars below
      }
    }
    // Saved customer-bid minutes (14 days) and this process's own, grouped into `tf`.
    const end = before ?? Date.now() + 60_000;
    const from = Math.max(Date.now() - SAVED_MS, frameStart(tf, end) - limit * tf * 60_000);
    let stored: { t: number; o: number; h: number; l: number; c: number }[] = [];
    try { stored = m.bars ? await m.bars.recent(s.symbol, s.digits, from, 5_000) : []; } catch { stored = []; }
    const mine = (await m.feed.candles(s.symbol))?.candles ?? [];
    const bars = groupFrames(combineBars(stored, mine).filter((b) => b.t >= from && b.t < end), tf).filter((b) => b.t < end).slice(-limit);
    return json({ symbol: s.symbol, digits: s.digits, tf, candles: bars, more: false, source: 'saved' });
  } catch {
    return json({ error: 'down' }, 503);
  }
}
