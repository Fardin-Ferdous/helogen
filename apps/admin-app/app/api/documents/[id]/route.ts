// A compliance officer opens a customer's document. Logged; shown so nothing in it can run.
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const { staff } = await requireStaff('kyc.documents');
  const s = await services();
  const { id } = await ctx.params;
  const file = s ? await s.kyc.openDocumentForStaff(id).catch(() => null) : null;
  if (!s || !file) return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
  await s.staff.audit(staff.id, 'kyc.document_viewed', id, { customer: file.userId });
  return new Response(new Uint8Array(file.bytes), {
    headers: {
      'content-type': file.mime,
      'content-disposition': `${file.ext === 'pdf' ? 'attachment' : 'inline'}; filename="document.${file.ext}"`,
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
      'cache-control': 'no-store, private',
      'cross-origin-resource-policy': 'same-origin',
    },
  });
}
