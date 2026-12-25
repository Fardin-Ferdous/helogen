// The Markets trading list's day data (owner, 2026-12-13): for each market the customer can see, today's saved prices
// since 00:00 UTC in 15-minute steps (the day chart), the day's opening price when it is known (the daily change),
// and which markets Helogen customers traded most over 30 days (totals only). Signed-in only, never cached.
// Display only: nothing here moves money or places a trade.
import { currentUser } from '@/lib/session';
import { market } from '@/lib/market';
import { deps } from '@/lib/deps';
import { controls } from '@/lib/controls';
import { mostTraded } from '@helogen/insight';

const DAY = 86_400_000;

export async function GET(): Promise<Response> {
  const headers = { 'content-type': 'application/json', 'cache-control': 'no-store' };
  const user = await currentUser();
  if (!user) return new Response(JSON.stringify({ error: 'signed_out' }), { status: 401, headers });
  // Same switch as the prices: no live prices, no day data.
  if (!controls().flags.isOn('markets.live_prices', { subjectId: user.user.id })) return new Response(JSON.stringify({ day: {}, popular: [] }), { headers });
  try {
    const m = await market();
    const snap = await m.feed.snapshot();
    const symbols = snap.quotes.map((q) => q.symbol);
    const dayStart = Math.floor(Date.now() / DAY) * DAY;
    const day: Record<string, { digits: number; open: number | null; closes: number[] }> = {};
    try {
      const got = m.bars ? await m.bars.daySeries(symbols, dayStart, 15) : new Map();
      for (const [k, v] of got) day[k] = v;
    } catch { /* the day chart and change are a bonus: prices still show */ }
    let popular: string[] = [];
    try {
      const d = await deps();
      if (d.query) popular = (await mostTraded(d.query, 30, 20)).map((p) => p.symbol).filter((s) => symbols.includes(s));
    } catch { /* no list: the tab shows its empty state */ }
    return new Response(JSON.stringify({ day, popular, dayStart }), { headers });
  } catch {
    return new Response(JSON.stringify({ error: 'down' }), { status: 503, headers });
  }
}
