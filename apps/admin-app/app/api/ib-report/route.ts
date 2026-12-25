// IB report CSV (Step 22): the range as filtered, formula-safe, partners by id and invite code only. Audited.
import { cleanIbFilter, ibReportCsv } from '@helogen/support';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';

export async function GET(request: Request): Promise<Response> {
  const { staff } = await requireStaff('partners.manage');
  const s = await services();
  if (!s) return new Response('Not available', { status: 503, headers: { 'cache-control': 'no-store' } });
  const f = cleanIbFilter(Object.fromEntries(new URL(request.url).searchParams));
  const r = await ibReportCsv(s.query, f);
  await s.staff.audit(staff.id, 'partners.ib_report_csv', 'partners', { rows: r.rows, from: f.from, to: f.to, status: f.status });
  return new Response(r.csv, {
    headers: {
      'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="ib-report-${f.from}-to-${f.to}.csv"`,
      'x-content-type-options': 'nosniff', 'cache-control': 'no-store, private',
    },
  });
}
