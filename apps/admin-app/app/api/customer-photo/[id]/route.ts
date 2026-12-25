// A customer's own profile photo for the staff customer page (owner, 2026-12-13: the photo shows everywhere).
// Staff with personal-data access only; the id must be a UUID; served as a plain JPEG that nothing in it can run.
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const none = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  await requireStaff('customers.personal');
  const { id } = await ctx.params;
  if (!UUID.test(id)) return none();
  const s = await services();
  const row = s ? (await s.query('SELECT data FROM user_avatars WHERE user_id = $1', [id]).catch(() => []))[0] : undefined;
  if (!row) return none();
  return new Response(new Uint8Array(row.data as Uint8Array), {
    headers: {
      'content-type': 'image/jpeg',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
      'cache-control': 'no-store, private',
      'cross-origin-resource-policy': 'same-origin',
    },
  });
}
