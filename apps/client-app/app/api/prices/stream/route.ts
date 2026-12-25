// Live prices pushed to signed-in users (Server-Sent Events). GET only, never cached. Same data as GET /api/prices
// (customer prices only), sent whenever it changes; a "ping" event every 15 s so the browser can tell a dead line
// from a quiet market. The markets.live_prices flag off: one "down" snapshot, then the stream ends.
// Too many open streams for this user → 429 (the browser falls back to polling /api/prices).
import { currentUser } from '@/lib/session';
import { controls } from '@/lib/controls';
import { priceHub, DOWN, LIFETIME_MS, PING_MS } from '@/lib/price-stream';

export const dynamic = 'force-dynamic';

export async function GET(req: Request): Promise<Response> {
  const user = await currentUser();
  if (!user) return new Response(JSON.stringify({ error: 'signed_out' }), { status: 401, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  const headers = { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' };
  let live: boolean;
  try { live = controls().flags.isOn('markets.live_prices', { subjectId: user.user.id }); } catch { live = false; }
  if (!live) return new Response(`retry: 30000\nevent: prices\ndata: ${DOWN}\n\n`, { headers });
  const hub = priceHub();
  if (!hub.canOpen(user.user.id)) return new Response(JSON.stringify({ error: 'too_many_streams' }), { status: 429, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'retry-after': '30' } });

  const enc = new TextEncoder();
  let stop: (() => void) | null = null;
  const stream = new ReadableStream<Uint8Array>({
    start(ctl) {
      let closed = false;
      let off: (() => void) | null = null;
      const send = (s: string) => { if (!closed) { try { ctl.enqueue(enc.encode(s)); } catch { end(); } } };
      const ping = setInterval(() => send(`event: ping\ndata: ${Date.now()}\n\n`), PING_MS);
      const life = setTimeout(() => end(), LIFETIME_MS);
      function end() {
        if (closed) return;
        closed = true;
        clearInterval(ping); clearTimeout(life);
        off?.();
        req.signal.removeEventListener('abort', end);
        try { ctl.close(); } catch { /* already closed */ }
      }
      off = hub.listen(user.user.id, (json) => send(`event: prices\ndata: ${json}\n\n`));
      stop = end;
      if (!off) { closed = true; clearInterval(ping); clearTimeout(life); ctl.error(new Error('too many streams')); return; }
      send('retry: 2000\n\n');
      req.signal.addEventListener('abort', end);
    },
    cancel() { stop?.(); },
  });
  return new Response(stream, { headers });
}
