// A shared chart picture (public: anyone with the link). Only the PNG, never who made it. Rate-limited per address;
// served with the strictest document policy (set in proxy.ts) and never sniffed as anything else.
import { RateLimiter } from '@helogen/identity';
import { lookFlags } from '@/lib/look';
import { requestContext } from '@/lib/session';
import { deps } from '@/lib/deps';
import { snapshotFile } from '@/lib/terminal/snapshots';
import { isSnapshotId } from '@/lib/terminal/snapshot-file';

const LIMIT = { name: 'public-snapshot', max: 120, windowMs: 60_000 } as const;
const plain = { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  if (!lookFlags().isOn('terminal.share') || !isSnapshotId(id)) return new Response('not found', { status: 404, headers: plain });
  const ctx = await requestContext();
  if (!(await new RateLimiter((await deps()).store).hit(LIMIT, ctx.ip ?? ctx.deviceId ?? 'unknown')).allowed) {
    return new Response('slow down', { status: 429, headers: { ...plain, 'retry-after': '30' } });
  }
  const f = await snapshotFile(id).catch(() => null);
  if (!f) return new Response('not found', { status: 404, headers: plain });
  return new Response(new Uint8Array(f.data), {
    headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400, immutable', 'x-content-type-options': 'nosniff', 'content-disposition': `inline; filename="helogen-chart-${id}.png"` },
  });
}
