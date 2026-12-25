/**
 * The customer's chart workspace in the database (flag terminal.layouts): saved layouts and pins/favourites. Server
 * only. Every statement is keyed by the signed-in user's id (never an id from the browser), so a customer can only
 * see, change or remove their own rows; a layout id from the browser only picks among them. Data is checked with the
 * pure checks in workspace.ts before it is written and again when it is read.
 */
import 'server-only';
import { RateLimiter } from '@helogen/identity';
import { deps } from '../deps';
import { isLayoutData, isLayoutId, isLayoutName, isChartPrefs, isSavedLayout, LAYOUTS_MAX, type ChartPrefs, type LayoutData, type SavedLayout } from './workspace';

const WRITES = { name: 'chart-workspace', max: 120, windowMs: 60_000 } as const;
export type WsProblem = 'bad' | 'name_taken' | 'full' | 'missing' | 'rate' | 'unavailable';
export type WsResult<T> = { ok: true; value: T } | { ok: false; problem: WsProblem };

async function db() {
  const d = await deps();
  return d.query ? { q: d.query, store: d.store } : null;
}
async function allowed(store: Awaited<ReturnType<typeof deps>>['store'], userId: string) {
  return (await new RateLimiter(store).hit(WRITES, userId)).allowed;
}
const row = (r: Record<string, unknown>): SavedLayout | null => {
  const v = { id: String(r.id), name: String(r.name), at: Math.round(Number(r.at) * 1000), data: r.data };
  return isSavedLayout(v) ? v : null; // a row that no longer passes the checks is left out, never shown half-read
};
const uniqueViolation = (e: unknown) => typeof e === 'object' && e !== null && (e as { code?: string }).code === '23505';

export async function listLayouts(userId: string): Promise<WsResult<SavedLayout[]>> {
  const d = await db();
  if (!d) return { ok: false, problem: 'unavailable' };
  const r = await d.q('SELECT id, name, data, extract(epoch FROM updated_at)::float8 AS at FROM chart_layouts WHERE user_id = $1 ORDER BY updated_at DESC LIMIT $2', [userId, LAYOUTS_MAX]);
  return { ok: true, value: r.map(row).filter((x): x is SavedLayout => x !== null) };
}

export async function createLayout(userId: string, name: unknown, data: unknown): Promise<WsResult<SavedLayout>> {
  if (!isLayoutName(name) || !isLayoutData(data)) return { ok: false, problem: 'bad' };
  const d = await db();
  if (!d) return { ok: false, problem: 'unavailable' };
  if (!(await allowed(d.store, userId))) return { ok: false, problem: 'rate' };
  try {
    // Insert only while the customer has fewer than the most allowed (one statement, so two quick saves cannot both pass).
    const r = await d.q(
      `INSERT INTO chart_layouts (user_id, name, data)
       SELECT $1, $2, $3::jsonb WHERE (SELECT count(*) FROM chart_layouts WHERE user_id = $1) < $4
       RETURNING id, name, data, extract(epoch FROM updated_at)::float8 AS at`,
      [userId, name, JSON.stringify(data), LAYOUTS_MAX],
    );
    const v = r[0] ? row(r[0]) : null;
    return v ? { ok: true, value: v } : { ok: false, problem: 'full' };
  } catch (e) {
    if (uniqueViolation(e)) return { ok: false, problem: 'name_taken' };
    throw e;
  }
}

export async function updateLayout(userId: string, id: unknown, data: unknown): Promise<WsResult<SavedLayout>> {
  if (!isLayoutId(id) || !isLayoutData(data)) return { ok: false, problem: 'bad' };
  const d = await db();
  if (!d) return { ok: false, problem: 'unavailable' };
  if (!(await allowed(d.store, userId))) return { ok: false, problem: 'rate' };
  const r = await d.q(
    `UPDATE chart_layouts SET data = $3::jsonb, updated_at = now() WHERE id = $2 AND user_id = $1
     RETURNING id, name, data, extract(epoch FROM updated_at)::float8 AS at`,
    [userId, id, JSON.stringify(data)],
  );
  const v = r[0] ? row(r[0]) : null;
  return v ? { ok: true, value: v } : { ok: false, problem: 'missing' };
}

export async function renameLayout(userId: string, id: unknown, name: unknown): Promise<WsResult<SavedLayout>> {
  if (!isLayoutId(id) || !isLayoutName(name)) return { ok: false, problem: 'bad' };
  const d = await db();
  if (!d) return { ok: false, problem: 'unavailable' };
  if (!(await allowed(d.store, userId))) return { ok: false, problem: 'rate' };
  try {
    const r = await d.q(
      `UPDATE chart_layouts SET name = $3, updated_at = now() WHERE id = $2 AND user_id = $1
       RETURNING id, name, data, extract(epoch FROM updated_at)::float8 AS at`,
      [userId, id, name],
    );
    const v = r[0] ? row(r[0]) : null;
    return v ? { ok: true, value: v } : { ok: false, problem: 'missing' };
  } catch (e) {
    if (uniqueViolation(e)) return { ok: false, problem: 'name_taken' };
    throw e;
  }
}

export async function deleteLayout(userId: string, id: unknown): Promise<WsResult<true>> {
  if (!isLayoutId(id)) return { ok: false, problem: 'bad' };
  const d = await db();
  if (!d) return { ok: false, problem: 'unavailable' };
  if (!(await allowed(d.store, userId))) return { ok: false, problem: 'rate' };
  const r = await d.q('DELETE FROM chart_layouts WHERE id = $2 AND user_id = $1 RETURNING id', [userId, id]);
  return r[0] ? { ok: true, value: true } : { ok: false, problem: 'missing' };
}

export async function getPrefs(userId: string): Promise<WsResult<ChartPrefs | null>> {
  const d = await db();
  if (!d) return { ok: false, problem: 'unavailable' };
  const r = await d.q('SELECT data FROM chart_prefs WHERE user_id = $1', [userId]);
  return { ok: true, value: r[0] && isChartPrefs(r[0].data) ? (r[0].data as ChartPrefs) : null };
}

export async function savePrefs(userId: string, prefs: unknown): Promise<WsResult<true>> {
  if (!isChartPrefs(prefs)) return { ok: false, problem: 'bad' };
  const d = await db();
  if (!d) return { ok: false, problem: 'unavailable' };
  if (!(await allowed(d.store, userId))) return { ok: false, problem: 'rate' };
  await d.q(
    `INSERT INTO chart_prefs (user_id, data) VALUES ($1, $2::jsonb)
     ON CONFLICT (user_id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
    [userId, JSON.stringify(prefs)],
  );
  return { ok: true, value: true };
}
export type { LayoutData };
