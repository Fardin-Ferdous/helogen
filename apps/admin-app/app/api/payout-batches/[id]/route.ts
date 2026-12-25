// Offline payouts (Step 15): the batch file, with each customer's full destination. Finance only; every download
// is counted on the batch, written on each payout and in the audit log. Cells can never run as formulas.
import { batchFile } from '@helogen/money';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const { staff } = await requireStaff('withdrawals.approve');
  const s = await services();
  const { id } = await ctx.params;
  const file = s ? await batchFile(s.query, id, staff.id, (sealed, userId) => { try { return s.payoutFiles.cipher.decrypt(sealed, `wd-dest:${userId}`); } catch { return null; } }) : null;
  if (!s || !file) return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
  await s.staff.audit(staff.id, 'payout.batch_file', id, { payouts: file.count });
  return new Response(file.csv, {
    headers: {
      'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${file.name}"`,
      'x-content-type-options': 'nosniff', 'cache-control': 'no-store, private',
    },
  });
}
