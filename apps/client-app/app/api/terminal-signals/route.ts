// Analyst views for one market, for the terminal's "Signals" lines (Settings → Show on chart → Signals).
// Signed-in customers only; GET; symbol checked by pattern. No analysis source connected = an honest empty list.
import { parseSymbol } from '@helogen/insight';
import { currentUser } from '@/lib/session';
import { json } from '@/lib/api';
import { insight } from '@/lib/insight';

export async function GET(request: Request): Promise<Response> {
  const user = await currentUser();
  if (!user) return json({ ok: false, error: 'signed_out' }, 401);
  const raw = new URL(request.url).searchParams.get('symbol') ?? '';
  if (!/^[A-Z0-9.]{3,16}$/.test(raw)) return json({ ok: false, error: 'symbol' }, 400);
  const symbol = parseSymbol(raw);
  if (!symbol) return json({ ok: true, status: 'ok', items: [] });
  try {
    const snap = await insight().views(symbol);
    const items = snap.items.slice(0, 5).map((v) => ({ id: v.id, direction: v.direction, title: v.title, entry: v.entry, targets: v.targets.slice(0, 3), stop: v.stop, publishedAt: v.publishedAt }));
    return json({ ok: true, status: snap.status, items });
  } catch (e) {
    console.error('[terminal-signals]', e instanceof Error ? e.message : 'error');
    return json({ ok: true, status: 'down', items: [] });
  }
}
