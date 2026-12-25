// Banner download for active partners (Step 21). Only active banners; sent as a download with its own type (read from
// the file's bytes when staff added it), never sniffed, and under the strict document policy set in the proxy.
import { currentUser } from '@/lib/session';
import { supportServices } from '@/lib/support';
import { controls } from '@/lib/controls';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const sess = await currentUser();
  if (!sess) return new Response('signed out', { status: 401 });
  const s = await supportServices();
  if (!s || !controls().flags.isOn('partners.marketing')) return new Response('unavailable', { status: 503 });
  if (!(await s.growth.requirePartner(sess.user.id).catch(() => null))) return new Response('not found', { status: 404 });
  const f = await s.marketing.bannerFile((await params).id, { includeArchived: false });
  if (!f) return new Response('not found', { status: 404 });
  const ext = f.mime === 'image/png' ? 'png' : f.mime === 'image/jpeg' ? 'jpg' : 'webp';
  const name = f.title.replace(/[^A-Za-z0-9 _-]/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'banner';
  return new Response(new Uint8Array(f.data), {
    headers: { 'content-type': f.mime, 'content-disposition': `attachment; filename="${name}.${ext}"`, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' },
  });
}
