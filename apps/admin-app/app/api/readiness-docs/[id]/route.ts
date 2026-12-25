// Production readiness: open a proof document (licence, bank letter, pen-test report). Admins only; every view is
// audited; served so nothing in it can run (download for PDFs, strict CSP, no caching).
import { decryptFile } from '@helogen/kyc';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';

const EXT: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const { staff } = await requireStaff('readiness.manage');
  const s = await services();
  const { id } = await ctx.params;
  const notFound = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
  const d = s ? await s.readiness.document(id) : null;
  if (!s || !d) return notFound();
  const stored = await s.readinessFiles.get(d.storageKey);
  if (!stored) return notFound();
  let bytes: Buffer;
  try {
    const aad = `readiness-doc:${d.storageKey}`;
    const key = Buffer.from(s.payoutFiles.cipher.decrypt(d.keySealed, aad), 'base64');
    bytes = decryptFile(stored, key, aad);
  } catch { return notFound(); }
  await s.staff.audit(staff.id, 'readiness.document_viewed', id, { section: d.category, kind: d.docKind });
  const ext = EXT[d.mime] ?? 'bin';
  return new Response(new Uint8Array(bytes), {
    headers: {
      'content-type': d.mime, 'content-disposition': `${ext === 'pdf' ? 'attachment' : 'inline'}; filename="${d.docKind}.${ext}"`,
      'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
      'cache-control': 'no-store, private', 'cross-origin-resource-policy': 'same-origin',
    },
  });
}
