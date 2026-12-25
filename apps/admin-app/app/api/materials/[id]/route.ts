// Staff download of a partner banner (Step 21), archived ones too. Sent as a download, never sniffed or run.
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  await requireStaff('partners.manage');
  const s = await services();
  const f = s ? await s.marketing.bannerFile((await ctx.params).id, { includeArchived: true }) : null;
  if (!f) return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
  const ext = f.mime === 'image/png' ? 'png' : f.mime === 'image/jpeg' ? 'jpg' : 'webp';
  return new Response(new Uint8Array(f.data), {
    headers: {
      'content-type': f.mime, 'content-disposition': `attachment; filename="banner.${ext}"`, 'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox", 'cache-control': 'no-store, private',
    },
  });
}
