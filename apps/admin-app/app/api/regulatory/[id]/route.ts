// Step 27: download a stored report exactly as made. Audited with its SHA-256.
import { regulatoryFile } from '@helogen/reports';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const { staff } = await requireStaff('regulatory.reports');
  const s = await services();
  if (!s) return new Response('Not available', { status: 503, headers: { 'cache-control': 'no-store' } });
  const { id } = await ctx.params;
  const f = await regulatoryFile(s.query, id);
  if (!f) return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
  await s.staff.audit(staff.id, 'regulatory.download', id, { file: f.name, sha256: f.sha256 });
  return new Response(new Uint8Array(f.body), {
    headers: {
      'content-type': f.type === 'text/csv' ? 'text/csv; charset=utf-8' : f.type, 'content-disposition': `attachment; filename="${f.name}"`,
      'x-content-type-options': 'nosniff', 'cache-control': 'no-store, private', 'x-content-sha256': f.sha256,
    },
  });
}
