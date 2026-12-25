// Deposit and withdrawal report downloads (Step 25): CSV (formula-safe) or Excel (our own writer). Customers by id
// only. Every download is audited with its filter and row count.
import { cleanMoneyFilter, moneyCsv, moneyXlsx, XLSX_TYPE } from '@helogen/reports';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';

export async function GET(request: Request): Promise<Response> {
  const { staff } = await requireStaff('reports.view');
  const s = await services();
  if (!s) return new Response('Not available', { status: 503, headers: { 'cache-control': 'no-store' } });
  const params = new URL(request.url).searchParams;
  const format = params.get('format') === 'xlsx' ? 'xlsx' : 'csv';
  const f = cleanMoneyFilter(Object.fromEntries(params));
  const name = `${f.kind}-${f.from}-to-${f.to}.${format}`;
  const out = format === 'xlsx' ? await moneyXlsx(s.query, f) : await moneyCsv(s.query, f);
  await s.staff.audit(staff.id, 'reports.money_export', f.kind, { format, rows: out.rows, from: f.from, to: f.to, status: f.status, currency: f.currency, method: f.method });
  return new Response(typeof out.body === 'string' ? out.body : new Uint8Array(out.body), {
    headers: {
      'content-type': format === 'xlsx' ? XLSX_TYPE : 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${name}"`,
      'x-content-type-options': 'nosniff', 'cache-control': 'no-store, private',
    },
  });
}
