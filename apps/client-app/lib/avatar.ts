/**
 * Profile photos (flag profile.photo). Server only: reads and writes the customer's OWN row in user_avatars, always
 * keyed by the signed-in user's id (never an id from the browser). A new photo at most every 10 seconds.
 */
import { deps } from './deps';
import { checkAvatar, type AvatarProblem } from './avatar-file';

export interface AvatarMeta { version: number }

export async function avatarMeta(userId: string): Promise<AvatarMeta | null> {
  const d = await deps();
  if (!d.query) return null;
  const r = await d.query('SELECT extract(epoch FROM updated_at)::float8 AS v FROM user_avatars WHERE user_id = $1', [userId]);
  return r[0] ? { version: Math.round(Number(r[0].v) * 1000) } : null;
}

export async function avatarFile(userId: string): Promise<Buffer | null> {
  const d = await deps();
  if (!d.query) return null;
  const r = await d.query('SELECT data FROM user_avatars WHERE user_id = $1', [userId]);
  return r[0] ? Buffer.from(r[0].data as Uint8Array) : null;
}

export type SaveResult = { ok: true; version: number } | { ok: false; problem: AvatarProblem | 'rate' | 'unavailable' };

export async function saveAvatar(userId: string, bytes: Buffer): Promise<SaveResult> {
  const d = await deps();
  if (!d.query) return { ok: false, problem: 'unavailable' };
  const c = checkAvatar(bytes);
  if (!c.ok) return c;
  // Insert, or replace only if the last change is older than 10 seconds (one statement, so two quick uploads cannot both pass).
  const r = await d.query(
    `INSERT INTO user_avatars (user_id, mime, data, width, height) VALUES ($1, 'image/jpeg', $2, $3, $4)
     ON CONFLICT (user_id) DO UPDATE SET data = EXCLUDED.data, width = EXCLUDED.width, height = EXCLUDED.height, updated_at = now()
       WHERE user_avatars.updated_at < now() - interval '10 seconds'
     RETURNING extract(epoch FROM updated_at)::float8 AS v`,
    [userId, c.data, c.width, c.height],
  );
  return r[0] ? { ok: true, version: Math.round(Number(r[0].v) * 1000) } : { ok: false, problem: 'rate' };
}

export async function removeAvatar(userId: string): Promise<boolean> {
  const d = await deps();
  if (!d.query) return false;
  await d.query('DELETE FROM user_avatars WHERE user_id = $1', [userId]);
  return true;
}
