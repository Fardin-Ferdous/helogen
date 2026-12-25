// One pass of the background engines, called once a day by the host's scheduler (vercel.json). Not for people.
import { env } from '@/lib/env';
import { cronAllowed } from '@/lib/cron-auth';
import { runEngines } from '@/lib/engines';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(req: Request): Promise<Response> {
  const headers = { 'cache-control': 'no-store' };
  if (!env.INLINE_ENGINES || !cronAllowed(req.headers.get('authorization'), env.CRON_SECRET)) return new Response('Not found', { status: 404, headers });
  const ran = await runEngines();
  return Response.json({ ok: Object.values(ran).every(Boolean) }, { headers });
}
