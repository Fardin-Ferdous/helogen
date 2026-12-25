// Trading hours of one market for the terminal (session shading on the chart, "Market is closed, opens in 04h 50m").
// Signed-in customers only; GET, never cached. Explains the server's rule only: every order is still checked by the
// TradingService's own session check. Flag trading.sessions off = the market counts as always open.
import { currentUser } from '@/lib/session';
import { json } from '@/lib/api';
import { controls } from '@/lib/controls';
import { sessionBook } from '@/lib/trading';

const DAY = 86_400_000;
const SYMBOL = /^[A-Z0-9.]{3,16}$/;

export async function GET(request: Request): Promise<Response> {
  const user = await currentUser();
  if (!user) return json({ ok: false, error: 'signed_out' }, 401);
  const symbol = new URL(request.url).searchParams.get('symbol') ?? '';
  if (!SYMBOL.test(symbol)) return json({ ok: false, error: 'bad_request' }, 400);
  try {
    const on = controls().flags.isOn('trading.sessions');
    const book = await sessionBook();
    await book.load();
    const now = Date.now();
    const day = (t: number) => new Date(t).toISOString().slice(0, 10);
    const holidays = on ? await book.holidaysFor(symbol, day(now - 7 * DAY), day(now + 30 * DAY)) : [];
    return json({ ok: true, hours: { on, windows: on ? book.windowsFor(symbol) : [], holidays } });
  } catch (e) {
    console.error('[market-hours]', e instanceof Error ? e.message : 'error');
    return json({ ok: false, error: 'server' }, 500);
  }
}
