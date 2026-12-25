// Download an approved customer-data export: only the person who asked, once, within 30 minutes.
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const { staff } = await requireStaff('exports.request');
  const s = await services();
  const { id } = await ctx.params;
  const customerId = s ? await s.staff.takeExport(staff, id) : null;
  if (!s || !customerId) return new Response('Not found (exports work once, for the person who asked, for 30 minutes)', { status: 404, headers: { 'cache-control': 'no-store' } });
  const [user, kycStatus, profile, phone, history, submissions] = await Promise.all([
    s.query(`SELECT id, email, country, status, created_at, email_verified_at FROM users WHERE id = $1`, [customerId]).then((r) => r[0]),
    s.kyc.status(customerId), s.kyc.profile(customerId), s.kyc.phoneOnFile(customerId),
    s.ledger.history(customerId, { limit: 5000 }), s.kyc.submissions(customerId),
  ]);
  const body = JSON.stringify({ exportedAt: new Date().toISOString(), customer: user, phone, profile, verification: kycStatus, submissions, money: history },
    (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2);
  return new Response(body, {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': `attachment; filename="customer-${customerId.slice(0, 8)}.json"`,
      'x-content-type-options': 'nosniff', 'cache-control': 'no-store, private',
    },
  });
}
