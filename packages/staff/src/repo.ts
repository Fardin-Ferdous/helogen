/**
 * Back-office database access. One-time things (tokens, challenges) are used in one statement,
 * so a race can never use them twice. Audit rows get their hash from the database (chain trigger).
 */
import type { Query } from '@helogen/identity';
import type { ApprovalKind, Role, SwitchKey } from './config.ts';

type Row = Record<string, unknown>;
const d = (v: unknown) => (v == null ? null : new Date(String(v)));
const json = (v: unknown) => (typeof v === 'string' ? JSON.parse(v) : v) as Record<string, unknown>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isUuid = (x: unknown): x is string => typeof x === 'string' && UUID.test(x);
const roles = (v: unknown): Role[] => (Array.isArray(v) ? v : String(v).replace(/^\{|\}$/g, '').split(',').filter(Boolean)) as Role[];

export interface Staff { id: string; email: string; name: string; roles: Role[]; status: 'invited' | 'active' | 'disabled'; createdAt: Date }
export interface StaffSession { id: string; staffId: string; createdAt: Date; expiresAt: Date }
export interface ApprovalRequest { id: string; kind: ApprovalKind; payload: Record<string, unknown>; reason: string; requestedBy: string; status: 'pending' | 'executed' | 'rejected' | 'expired'; createdAt: Date; expiresAt: Date; decidedAt: Date | null; result: Record<string, unknown> | null; votes: { staffId: string; vote: 'approve' | 'reject'; at: Date }[] }
export interface AuditRow { id: number; at: Date; actor: string | null; action: string; target: string | null; details: Record<string, unknown>; prevHash: string; hash: string }

const toStaff = (r: Row): Staff => ({ id: String(r.id), email: String(r.email), name: String(r.name), roles: roles(r.roles), status: r.status as Staff['status'], createdAt: d(r.created_at)! });
const STAFF_COLS = 'id, email, name, roles, status, created_at';

export class StaffRepo {
  constructor(private readonly q: Query) {}

  /* ----- staff ----- */
  async create(p: { email: string; name: string; roles: Role[] }): Promise<Staff | 'exists'> {
    const r = (await this.q(`INSERT INTO staff_users (email, name, roles) VALUES ($1, $2, string_to_array($3, ',')) ON CONFLICT (email) DO NOTHING RETURNING ${STAFF_COLS}`,
      [p.email, p.name, p.roles.join(',')]))[0];
    return r ? toStaff(r) : 'exists';
  }
  async byId(id: string): Promise<Staff | null> {
    if (!isUuid(id)) return null;
    const r = (await this.q(`SELECT ${STAFF_COLS} FROM staff_users WHERE id = $1`, [id]))[0];
    return r ? toStaff(r) : null;
  }
  async byEmail(email: string): Promise<Staff | null> {
    const r = (await this.q(`SELECT ${STAFF_COLS} FROM staff_users WHERE email = $1`, [email]))[0];
    return r ? toStaff(r) : null;
  }
  /** Password hash for sign-in (null = no password set). */
  async passwordHash(staffId: string): Promise<string | null> {
    if (!isUuid(staffId)) return null;
    const r = (await this.q(`SELECT password_hash FROM staff_users WHERE id = $1`, [staffId]))[0];
    return r?.password_hash == null ? null : String(r.password_hash);
  }
  async setPasswordHash(staffId: string, h: string): Promise<boolean> {
    return (await this.q(`UPDATE staff_users SET password_hash = $2, password_set_at = now() WHERE id = $1 RETURNING id`, [staffId, h])).length === 1;
  }
  async list(): Promise<Staff[]> { return (await this.q(`SELECT ${STAFF_COLS} FROM staff_users ORDER BY created_at`, [])).map(toStaff); }
  async setRoles(id: string, r: Role[]): Promise<boolean> {
    return (await this.q(`UPDATE staff_users SET roles = string_to_array($2, ',') WHERE id = $1 RETURNING id`, [id, r.join(',')])).length === 1;
  }
  async setStatus(id: string, status: Staff['status']): Promise<boolean> {
    return (await this.q(`UPDATE staff_users SET status = $2 WHERE id = $1 RETURNING id`, [id, status])).length === 1;
  }

  /* ----- one-time tokens ----- */
  async addToken(staffId: string, hash: string, purpose: 'enroll' | 'dev_login', expires: Date) {
    await this.q(`INSERT INTO staff_tokens (token_hash, staff_id, purpose, expires_at) VALUES ($1, $2, $3, $4) RETURNING token_hash`, [hash, staffId, purpose, expires.toISOString()]);
  }
  /** Uses a token once (one statement): returns its staff id, or null if unknown, used, expired or the wrong kind. */
  async useToken(hash: string, purpose: 'enroll' | 'dev_login'): Promise<string | null> {
    const r = (await this.q(`UPDATE staff_tokens SET used_at = now() WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now() RETURNING staff_id`, [hash, purpose]))[0];
    return r ? String(r.staff_id) : null;
  }
  /** Checks a token without using it (to show the enrolment page). */
  async peekToken(hash: string, purpose: 'enroll' | 'dev_login'): Promise<string | null> {
    const r = (await this.q(`SELECT staff_id FROM staff_tokens WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now()`, [hash, purpose]))[0];
    return r ? String(r.staff_id) : null;
  }

  /* ----- passkeys ----- */
  async addChallenge(purpose: 'login' | 'enroll', challenge: string, staffId: string | null, expires: Date): Promise<string> {
    return String((await this.q(`INSERT INTO staff_challenges (purpose, challenge, staff_id, expires_at) VALUES ($1, $2, $3, $4) RETURNING id`, [purpose, challenge, staffId, expires.toISOString()]))[0]!.id);
  }
  async useChallenge(id: string, purpose: 'login' | 'enroll'): Promise<{ challenge: string; staffId: string | null } | null> {
    if (!isUuid(id)) return null;
    const r = (await this.q(`UPDATE staff_challenges SET used_at = now() WHERE id = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now() RETURNING challenge, staff_id`, [id, purpose]))[0];
    return r ? { challenge: String(r.challenge), staffId: r.staff_id == null ? null : String(r.staff_id) } : null;
  }
  async addPasskey(staffId: string, p: { credentialId: string; publicKey: string; signCount: number; aaguid: string }) {
    await this.q(`INSERT INTO staff_passkeys (staff_id, credential_id, public_key, sign_count, aaguid) VALUES ($1, $2, $3, $4, $5) RETURNING id`, [staffId, p.credentialId, p.publicKey, p.signCount, p.aaguid]);
  }
  async passkey(credentialId: string): Promise<{ staffId: string; publicKey: string; signCount: number } | null> {
    const r = (await this.q(`SELECT staff_id, public_key, sign_count FROM staff_passkeys WHERE credential_id = $1`, [credentialId]))[0];
    return r ? { staffId: String(r.staff_id), publicKey: String(r.public_key), signCount: Number(r.sign_count) } : null;
  }
  async passkeyCount(staffId: string): Promise<number> {
    return Number((await this.q(`SELECT count(*) AS n FROM staff_passkeys WHERE staff_id = $1`, [staffId]))[0]!.n);
  }
  /** Counter must only go forward (one statement: a cloned key racing the real one loses). */
  async bumpCounter(credentialId: string, from: number, to: number): Promise<boolean> {
    return (await this.q(`UPDATE staff_passkeys SET sign_count = $3, last_used_at = now() WHERE credential_id = $1 AND sign_count = $2 RETURNING id`, [credentialId, from, to])).length === 1;
  }

  /* ----- sessions ----- */
  async addSession(staffId: string, tokenHash: string, idleMs: number, maxMs: number, ip: string | null, ua: string | null): Promise<void> {
    await this.q(`INSERT INTO staff_sessions (staff_id, token_hash, idle_expires_at, expires_at, ip, user_agent)
      VALUES ($1, $2, now() + make_interval(secs => $3 / 1000.0), now() + make_interval(secs => $4 / 1000.0), $5, $6) RETURNING id`,
      [staffId, tokenHash, idleMs, maxMs, ip, ua?.slice(0, 512) ?? null]);
  }
  /**
   * Finds a live session and slides its idle timer, in one statement. Disabled staff have no sessions.
   * The timer slides at most every 30 seconds: a page sends several requests at once (page, menu, bell), and writing
   * the same row from each made them collide and retry under SERIALIZABLE. The idle limit can only come up to 30
   * seconds early, never late.
   */
  async touchSession(tokenHash: string, idleMs: number): Promise<{ session: StaffSession; staff: Staff } | null> {
    const r = (await this.q(
      `WITH live AS (
         SELECT s.id, s.staff_id, s.created_at, s.expires_at, s.last_seen_at, u.id AS uid, u.email, u.name, u.roles, u.status, u.created_at AS ucreated
         FROM staff_sessions s JOIN staff_users u ON u.id = s.staff_id
         WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.idle_expires_at > now() AND s.expires_at > now() AND u.status = 'active'
       ), slide AS (
         UPDATE staff_sessions s SET last_seen_at = now(), idle_expires_at = least(s.expires_at, now() + make_interval(secs => $2 / 1000.0))
         FROM live WHERE s.id = live.id AND live.last_seen_at < now() - interval '30 seconds'
         RETURNING s.id
       )
       SELECT id, staff_id, created_at, expires_at, uid, email, name, roles, status, ucreated FROM live`, [tokenHash, idleMs]))[0];
    if (!r) return null;
    return { session: { id: String(r.id), staffId: String(r.staff_id), createdAt: d(r.created_at)!, expiresAt: d(r.expires_at)! },
      staff: toStaff({ id: r.uid, email: r.email, name: r.name, roles: r.roles, status: r.status, created_at: r.ucreated }) };
  }
  async revokeSession(tokenHash: string) { await this.q(`UPDATE staff_sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL RETURNING id`, [tokenHash]); }
  async revokeAll(staffId: string) { await this.q(`UPDATE staff_sessions SET revoked_at = now() WHERE staff_id = $1 AND revoked_at IS NULL RETURNING id`, [staffId]); }

  /* ----- approvals ----- */
  async createRequest(p: { kind: ApprovalKind; payload: Record<string, unknown>; reason: string; requestedBy: string }): Promise<string> {
    return String((await this.q(`INSERT INTO approval_requests (kind, payload, reason, requested_by) VALUES ($1, $2::jsonb, $3, $4) RETURNING id`,
      [p.kind, JSON.stringify(p.payload), p.reason, p.requestedBy]))[0]!.id);
  }
  async request(id: string): Promise<ApprovalRequest | null> {
    if (!isUuid(id)) return null;
    const r = (await this.q(`SELECT r.*, coalesce((SELECT json_agg(json_build_object('staffId', v.staff_id, 'vote', v.vote, 'at', v.at) ORDER BY v.at) FROM approval_votes v WHERE v.request_id = r.id), '[]'::json) AS votes
      FROM approval_requests r WHERE r.id = $1`, [id]))[0];
    return r ? this.toRequest(r) : null;
  }
  async requests(status: string | null, limit = 100): Promise<ApprovalRequest[]> {
    const rows = await this.q(`SELECT r.*, coalesce((SELECT json_agg(json_build_object('staffId', v.staff_id, 'vote', v.vote, 'at', v.at) ORDER BY v.at) FROM approval_votes v WHERE v.request_id = r.id), '[]'::json) AS votes
      FROM approval_requests r WHERE ($1::text IS NULL OR r.status = $1) ORDER BY r.created_at DESC LIMIT $2`, [status, limit]);
    return rows.map((r) => this.toRequest(r));
  }
  private toRequest(r: Row): ApprovalRequest {
    const votes = (typeof r.votes === 'string' ? JSON.parse(r.votes) : r.votes) as { staffId: string; vote: 'approve' | 'reject'; at: string }[];
    return { id: String(r.id), kind: r.kind as ApprovalKind, payload: json(r.payload), reason: String(r.reason), requestedBy: String(r.requested_by), status: r.status as ApprovalRequest['status'],
      createdAt: d(r.created_at)!, expiresAt: d(r.expires_at)!, decidedAt: d(r.decided_at), result: r.result == null ? null : json(r.result),
      votes: votes.map((v) => ({ staffId: String(v.staffId), vote: v.vote, at: new Date(v.at) })) };
  }
  /** The database refuses self-votes and votes on closed requests (trigger). */
  async vote(requestId: string, staffId: string, vote: 'approve' | 'reject'): Promise<'ok' | 'duplicate' | 'refused' | 'denied'> {
    try {
      const r = await this.q(`INSERT INTO approval_votes (request_id, staff_id, vote) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING staff_id`, [requestId, staffId, vote]);
      return r.length === 1 ? 'ok' : 'duplicate';
    } catch (e) {
      if (/only an active admin/.test(String((e as Error).message))) return 'denied';
      if (/request is not open/.test(String((e as Error).message))) return 'refused';
      throw e;
    }
  }
  /** pending → executed / rejected / expired, once. The database refuses "executed" without an admin's approval. */
  async closeRequest(id: string, status: 'executed' | 'rejected' | 'expired', result: Record<string, unknown> | null): Promise<boolean> {
    return (await this.q(`UPDATE approval_requests SET status = $2, decided_at = now(), result = $3::jsonb WHERE id = $1 AND status = 'pending' RETURNING id`,
      [id, status, result ? JSON.stringify(result) : null])).length === 1;
  }

  /** Records what an executed request did, once (the database allows nothing else on a closed request). */
  async setResult(id: string, result: Record<string, unknown>): Promise<boolean> {
    return (await this.q(`UPDATE approval_requests SET result = $2::jsonb WHERE id = $1 AND status = 'executed' AND result IS NULL RETURNING id`, [id, JSON.stringify(result)])).length === 1;
  }

  /* ----- switches ----- */
  async switches(): Promise<{ key: SwitchKey; engaged: boolean; until: Date | null }[]> {
    return (await this.q(`SELECT key, engaged AND (engaged_until IS NULL OR engaged_until > now()) AS on, engaged_until FROM kill_switches ORDER BY key`, []))
      .map((r) => ({ key: r.key as SwitchKey, engaged: r.on === true || r.on === 't', until: r.on === true || r.on === 't' ? d(r.engaged_until) : null }));
  }
  async setSwitch(key: SwitchKey, engaged: boolean, until: Date | null, requestId: string): Promise<boolean> {
    return (await this.q(`UPDATE kill_switches SET engaged = $2, engaged_until = $3, request_id = $4, updated_at = now() WHERE key = $1 RETURNING key`,
      [key, engaged, until?.toISOString() ?? null, requestId])).length === 1;
  }

  /* ----- exports ----- */
  async addExport(requestId: string, staffId: string, customerId: string, expires: Date): Promise<string> {
    return String((await this.q(`INSERT INTO data_exports (request_id, staff_id, customer_id, expires_at) VALUES ($1, $2, $3, $4) RETURNING id`, [requestId, staffId, customerId, expires.toISOString()]))[0]!.id);
  }
  /** Download once, only by the person who asked, only before it expires (one statement). */
  async useExport(id: string, staffId: string): Promise<string | null> {
    if (!isUuid(id)) return null;
    const r = (await this.q(`UPDATE data_exports SET downloaded_at = now() WHERE id = $1 AND staff_id = $2 AND downloaded_at IS NULL AND expires_at > now() RETURNING customer_id`, [id, staffId]))[0];
    return r ? String(r.customer_id) : null;
  }
  async exportsFor(staffId: string): Promise<{ id: string; customerId: string; expiresAt: Date; downloadedAt: Date | null }[]> {
    return (await this.q(`SELECT id, customer_id, expires_at, downloaded_at FROM data_exports WHERE staff_id = $1 ORDER BY expires_at DESC LIMIT 20`, [staffId]))
      .map((r) => ({ id: String(r.id), customerId: String(r.customer_id), expiresAt: d(r.expires_at)!, downloadedAt: d(r.downloaded_at) }));
  }

  /* ----- audit ----- */
  async audit(actor: string | null, action: string, target: string | null, details: Record<string, unknown> = {}, ip: string | null = null): Promise<void> {
    await this.q(`INSERT INTO audit_log (actor, action, target, details, ip) VALUES ($1, $2, $3, $4::jsonb, $5) RETURNING id`, [actor, action, target?.slice(0, 200) ?? null, JSON.stringify(details), ip]);
  }
  async auditPage(beforeId: number | null, limit = 100): Promise<AuditRow[]> {
    return (await this.q(`SELECT * FROM audit_log WHERE ($1::bigint IS NULL OR id < $1) ORDER BY id DESC LIMIT $2`, [beforeId, limit])).map((r) => ({
      id: Number(r.id), at: d(r.at)!, actor: r.actor == null ? null : String(r.actor), action: String(r.action), target: r.target == null ? null : String(r.target),
      details: json(r.details), prevHash: String(r.prev_hash), hash: String(r.hash) }));
  }
  /** Re-computes every hash and link. Returns the first broken row id, or null when the whole chain is intact. */
  async verifyAudit(): Promise<{ rows: number; brokenAt: number | null; lastHash: string | null }> {
    const r = (await this.q(
      `WITH c AS (
         SELECT id, hash, prev_hash, lag(hash) OVER (ORDER BY id) AS before,
                audit_row_hash(prev_hash, id, at, actor, action, target, details) AS again FROM audit_log)
       SELECT (SELECT count(*) FROM c) AS n,
              (SELECT min(id) FROM c WHERE hash <> again OR prev_hash <> coalesce(before, repeat('0', 64))) AS broken,
              (SELECT hash FROM c ORDER BY id DESC LIMIT 1) AS last`, []))[0]!;
    return { rows: Number(r.n), brokenAt: r.broken == null ? null : Number(r.broken), lastHash: r.last == null ? null : String(r.last) };
  }
}
