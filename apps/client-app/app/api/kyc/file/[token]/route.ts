// Shows one of the signed-in customer's own documents through a signed 5-minute link.
// Anything wrong (other user, old or changed link) is a plain 404. The response can never run code:
// fixed type, no sniffing, sandboxed, not cached, not embeddable by other sites.
import { currentUser } from '@/lib/session';
import { kyc } from '@/lib/kyc';

const notFound = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });

export async function GET(_request: Request, ctx: { params: Promise<{ token: string }> }): Promise<Response> {
  const sess = await currentUser();
  if (!sess) return notFound();
  const k = await kyc();
  if (!k) return notFound();
  const { token } = await ctx.params;
  let raw: string;
  try { raw = decodeURIComponent(token); } catch { return notFound(); }
  const file = await k.kyc.openFile(sess.user.id, raw).catch(() => null);
  if (!file) return notFound();
  return new Response(new Uint8Array(file.bytes), {
    headers: {
      'content-type': file.mime,
      // Pictures open in the tab; PDFs download (browsers do not run their PDF viewer inside a sandbox).
      'content-disposition': `${file.ext === 'pdf' ? 'attachment' : 'inline'}; filename="document.${file.ext}"`,
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
      'cross-origin-resource-policy': 'same-origin',
      'cache-control': 'no-store, private',
      'referrer-policy': 'no-referrer',
    },
  });
}
