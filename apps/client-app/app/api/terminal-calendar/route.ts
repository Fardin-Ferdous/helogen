// Economic calendar for the terminal's Calendar panel and the event marks on the chart's time axis.
// Signed-in customers only; GET; never cached here (the insight service caches the provider once for everyone).
// No calendar source connected = an honest empty list (never made-up events).
import { parseCalendarFilter } from '@helogen/insight';
import { currentUser } from '@/lib/session';
import { json } from '@/lib/api';
import { insight } from '@/lib/insight';

export async function GET(request: Request): Promise<Response> {
  const user = await currentUser();
  if (!user) return json({ ok: false, error: 'signed_out' }, 401);
  const q = Object.fromEntries(new URL(request.url).searchParams);
  const f = parseCalendarFilter({ period: q.period ?? 'today', imp: q.imp ?? '' });
  try {
    const snap = await insight().calendar(f, 0);
    const items = snap.items.slice(0, 120).map((e) => ({ id: e.id, time: e.time, country: e.country, currency: e.currency, title: e.title, importance: e.importance, actual: e.actual, forecast: e.forecast, previous: e.previous }));
    return json({ ok: true, status: snap.status, items });
  } catch (e) {
    console.error('[terminal-calendar]', e instanceof Error ? e.message : 'error');
    return json({ ok: true, status: 'down', items: [] });
  }
}
