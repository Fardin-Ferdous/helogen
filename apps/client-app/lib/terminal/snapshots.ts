/**
 * Shared chart pictures (flag terminal.share). Server only. A customer saves a picture of their own chart and gets a
 * link; anyone with the link can see the picture, nothing else. Saving is keyed by the signed-in user's id (never an
 * id from the browser); at most 20 a hour and 100 kept per customer (the oldest go first).
 */
import 'server-only';
import { randomBytes } from 'node:crypto';
import { RateLimiter } from '@helogen/identity';
import { deps } from '../deps';
import { checkSnapshot, isSnapshotId, type SnapshotProblem } from './snapshot-file';

export const SNAPSHOTS_KEPT = 100;
const LIMIT = { name: 'chart-snapshot', max: 20, windowMs: 60 * 60_000 } as const;

export type SnapshotSave = { ok: true; id: string } | { ok: false; problem: SnapshotProblem | 'rate' | 'unavailable' };

export async function saveSnapshot(userId: string, bytes: Buffer): Promise<SnapshotSave> {
  const d = await deps();
  if (!d.query) return { ok: false, problem: 'unavailable' };
  const c = checkSnapshot(bytes);
  if (!c.ok) return c;
  if (!(await new RateLimiter(d.store).hit(LIMIT, userId)).allowed) return { ok: false, problem: 'rate' };
  const id = randomBytes(16).toString('base64url');
  await d.query('INSERT INTO chart_snapshots (id, user_id, data, width, height) VALUES ($1, $2, $3, $4, $5)', [id, userId, c.data, c.width, c.height]);
  await d.query(
    `DELETE FROM chart_snapshots WHERE user_id = $1 AND id NOT IN
       (SELECT id FROM chart_snapshots WHERE user_id = $1 ORDER BY created_at DESC LIMIT ${SNAPSHOTS_KEPT})`,
    [userId],
  );
  return { ok: true, id };
}

/** The picture behind a link (public: the id is the only key). */
export async function snapshotFile(id: string): Promise<{ data: Buffer; width: number; height: number; at: number } | null> {
  if (!isSnapshotId(id)) return null;
  const d = await deps();
  if (!d.query) return null;
  const r = await d.query('SELECT data, width, height, extract(epoch FROM created_at)::float8 AS at FROM chart_snapshots WHERE id = $1', [id]);
  return r[0] ? { data: Buffer.from(r[0].data as Uint8Array), width: Number(r[0].width), height: Number(r[0].height), at: Math.round(Number(r[0].at) * 1000) } : null;
}
