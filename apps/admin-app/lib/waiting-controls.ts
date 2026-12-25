// Customer controls still waiting for an admin (owner, 2026-12-15), so a page shows "waiting" instead of a second form.
import 'server-only';
import type { Services } from './services';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Customer controls still waiting for an admin, as `${action}:${accountId or strategyId or ''}` (CustomerControl's `waiting`). */
export async function waitingControls(s: Services, customerId?: string): Promise<Set<string>> {
  const rows = await s.query(`SELECT payload->>'action' AS action, coalesce(payload->>'accountId', payload->>'strategyId', '') AS target FROM approval_requests
    WHERE kind = 'customer_control' AND status = 'pending' AND expires_at > now() AND ($1::text IS NULL OR payload->>'customerId' = $1) LIMIT 500`, [customerId && UUID.test(customerId) ? customerId : null]);
  return new Set(rows.map((r) => `${String(r.action)}:${String(r.target)}`));
}
