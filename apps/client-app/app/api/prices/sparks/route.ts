// The Markets page's small live charts: the last hour of real one-minute closes (customer bid) for every market the
// customer can see. Signed-in only, never cached, one database query. Display only.
import { currentUser } from '@/lib/session';
import { market } from '@/lib/market';
import { joinCloses } from '@/lib/sparks';
import { controls } from '@/lib/controls';

const HOUR = 3_600_000;

export async function GET(): Promise<Response> {
  const headers = { 'content-type': 'application/json', 'cache-control': 'no-store' };
  const user = await currentUser();
  if (!user) return new Response(JSON.stringify({ error: 'signed_out' }), { status: 401, headers });
  // Same switch as the prices: no live prices, no charts.
  if (!controls().flags.isOn('markets.live_prices', { subjectId: user.user.id })) return new Response(JSON.stringify({ sparks: {} }), { headers });
  try {
    const m = await market();
    const snap = await m.feed.snapshot();
    const symbols = snap.quotes.map((q) => q.symbol);
    let stored = new Map<string, { t: number; c: number; digits: number }[]>();
    try { stored = m.bars ? await m.bars.closes(symbols, Date.now() - HOUR) : stored; } catch { /* history is a bonus */ }
    const out: Record<string, number[]> = {};
    for (const s of symbols) {
      const live = await m.feed.candles(s);
      if (!live) continue;
      const saved = (stored.get(s) ?? []).filter((b) => b.digits === live.digits);
      const pts = joinCloses(saved, live.candles.map((b) => ({ t: b.t, c: b.c })), 60);
      if (pts.length >= 2) out[s] = pts;
    }
    return new Response(JSON.stringify({ sparks: out }), { headers });
  } catch {
    return new Response(JSON.stringify({ error: 'down' }), { status: 503, headers });
  }
}
