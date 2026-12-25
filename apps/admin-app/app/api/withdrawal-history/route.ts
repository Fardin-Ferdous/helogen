// Withdrawals history CSV (Step 16): the whole filter, formula-safe, no destinations. Finance only; audited.
import { cleanFilter, withdrawalHistoryCsv } from '@helogen/money';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';

export async function GET(request: Request): Promise<Response> {
  const { staff } = await requireStaff('withdrawals.approve');
  const s = await services();
  if (!s) return new Response('Not available', { status: 503, headers: { 'cache-control': 'no-store' } });
  const f = cleanFilter(Object.fromEntries(new URL(request.url).searchParams));
  const r = await withdrawalHistoryCsv(s.query, { ...f, before: null });
  await s.staff.audit(staff.id, 'withdrawals.history_csv', 'withdrawals', { rows: r.rows, truncated: r.truncated, filter: { q: f.q ? 'set' : null, status: f.status, channel: f.channel, currency: f.currency, from: f.from, to: f.to } });
  return new Response(r.csv, {
    headers: {
      'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="withdrawals-${new Date().toISOString().slice(0, 10)}.csv"`,
      'x-content-type-options': 'nosniff', 'cache-control': 'no-store, private',
    },
  });
}
