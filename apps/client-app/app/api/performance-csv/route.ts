// CSV of the signed-in customer's closed orders (same filters as the Performance page).
// Own accounts only (checked in the service and again in SQL); formula-like text cells are neutralised.
import { currentUser } from '@/lib/session';
import { RateLimiter } from '@helogen/identity';
import { performance } from '@/lib/insight';
import { deps } from '@/lib/deps';

/** Each download can read up to 10,000 rows: at most 20 per customer per 10 minutes. */
const CSV_LIMIT = { name: 'perf-csv', max: 20, windowMs: 10 * 60_000 } as const;

export async function GET(request: Request): Promise<Response> {
  const sess = await currentUser();
  if (!sess) return new Response('signed out', { status: 401, headers: { 'cache-control': 'no-store' } });
  const svc = await performance();
  if (!svc) return new Response('unavailable', { status: 503, headers: { 'cache-control': 'no-store' } });
  if (!(await new RateLimiter((await deps()).store).hit(CSV_LIMIT, sess.user.id)).allowed) {
    return new Response('too many downloads, try again in a few minutes', { status: 429, headers: { 'cache-control': 'no-store', 'retry-after': '600' } });
  }
  const p = new URL(request.url).searchParams;
  const s = (k: string) => { const v = p.get(k); return v && v.length <= 200 ? v : undefined; };
  const r = await svc.csv(sess.user.id, { account: s('account'), currency: s('currency'), period: s('period'), symbol: s('symbol'), from: s('from'), to: s('to') });
  if (!r.ok) return new Response('not found', { status: 404, headers: { 'cache-control': 'no-store' } });
  const day = new Date().toISOString().slice(0, 10);
  return new Response(`\uFEFF${r.csv}`, {
    headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="helogen-orders-${day}.csv"`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
  });
}
