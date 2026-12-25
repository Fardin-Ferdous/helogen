// Sentiment bar of the terminal's order panel: the buy / sell split of Helogen customers' open lots on one market.
// Signed-in customers only; GET; symbol checked by pattern; percentages only (no person, account or deal), and
// nothing at all when fewer than five people hold a position. Never cached.
import { sentiment } from '@helogen/insight';
import { currentUser } from '@/lib/session';
import { json } from '@/lib/api';
import { deps } from '@/lib/deps';

export async function GET(request: Request): Promise<Response> {
  const user = await currentUser();
  if (!user) return json({ ok: false, error: 'signed_out' }, 401);
  const symbol = new URL(request.url).searchParams.get('symbol') ?? '';
  if (!/^[A-Z0-9.]{3,16}$/.test(symbol)) return json({ ok: false, error: 'symbol' }, 400);
  try {
    const d = await deps();
    const s = d.query ? await sentiment(d.query, symbol) : null;
    return json({ ok: true, sentiment: s ? { buy: s.buyPercent, sell: s.sellPercent } : null });
  } catch (e) {
    console.error('[terminal-sentiment]', e instanceof Error ? e.message : 'error');
    return json({ ok: true, sentiment: null });
  }
}
