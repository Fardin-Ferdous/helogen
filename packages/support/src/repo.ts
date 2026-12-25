/**
 * Support storage (PostgreSQL): tickets, chat, messages (sealed), support PIN.
 * Every customer read filters by user_id; staff reads go through the service, which checks permissions.
 * Text is stored sealed (encrypted) — this file never sees plain text, only the sealed strings.
 */
import type { Query } from '@helogen/identity';

export type TicketStatus = 'waiting_support' | 'waiting_customer' | 'closed';
export type TicketChannel = 'ticket' | 'chat';
export const TICKET_CATEGORIES = ['account', 'deposit', 'withdrawal', 'verification', 'trading', 'copy', 'partner', 'other'] as const;
export type TicketCategory = (typeof TICKET_CATEGORIES)[number];

export interface TicketRow {
  id: string; number: number; userId: string; channel: TicketChannel; category: TicketCategory; subjectSealed: string;
  status: TicketStatus; assignedTo: string | null; createdAt: Date; updatedAt: Date; closedAt: Date | null; closedBy: 'customer' | 'staff' | null;
}
export interface MessageRow { id: number; ticketId: string; author: 'customer' | 'staff' | 'system'; staffId: string | null; internal: boolean; bodySealed: string; createdAt: Date }
export interface PinRow { pinHash: string; failed: number; lockedUntil: Date | null; setAt: Date }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: unknown): s is string => typeof s === 'string' && UUID.test(s);
const d = (v: unknown) => (v instanceof Date ? v : new Date(String(v)));
const dn = (v: unknown) => (v === null || v === undefined ? null : d(v));

const T_COLS = 't.id, t.number, t.user_id, t.channel, t.category, t.subject_sealed, t.status, t.assigned_to, t.created_at, t.updated_at, t.closed_at, t.closed_by';
const toTicket = (r: Record<string, unknown>): TicketRow => ({
  id: String(r.id), number: Number(r.number), userId: String(r.user_id), channel: r.channel as TicketChannel, category: r.category as TicketCategory,
  subjectSealed: String(r.subject_sealed), status: r.status as TicketStatus, assignedTo: (r.assigned_to as string) ?? null,
  createdAt: d(r.created_at), updatedAt: d(r.updated_at), closedAt: dn(r.closed_at), closedBy: (r.closed_by as TicketRow['closedBy']) ?? null,
});
const toMessage = (r: Record<string, unknown>): MessageRow => ({
  id: Number(r.id), ticketId: String(r.ticket_id), author: r.author as MessageRow['author'], staffId: (r.staff_id as string) ?? null,
  internal: r.internal === true || r.internal === 't', bodySealed: String(r.body_sealed), createdAt: d(r.created_at),
});

export class SupportRepo {
  constructor(private readonly q: Query) {}

  /* ---------------- tickets ---------------- */
  /** New ticket (or chat) with its first message, in one statement. 'chat_open' = this customer already has an open chat. */
  async createTicket(t: { id: string; userId: string; channel: TicketChannel; category: TicketCategory; subjectSealed: string; bodySealed: string; maxOpen: number }): Promise<TicketRow | 'chat_open' | 'too_many'> {
    try {
      const rows = await this.q(
        `WITH ok AS (SELECT 1 AS x WHERE (SELECT count(*) FROM tickets WHERE user_id = $2 AND status <> 'closed') < $7),
         t AS (INSERT INTO tickets (id, user_id, channel, category, subject_sealed)
               SELECT $1, $2, $3, $4, $5 FROM ok RETURNING *),
         m AS (INSERT INTO ticket_messages (ticket_id, author, body_sealed) SELECT id, 'customer', $6 FROM t RETURNING id)
         SELECT ${T_COLS} FROM t`,
        [t.id, t.userId, t.channel, t.category, t.subjectSealed, t.bodySealed, t.maxOpen]);
      return rows[0] ? toTicket(rows[0]) : 'too_many';
    } catch (e) {
      if (/tickets_one_open_chat/.test(String((e as Error).message))) return 'chat_open';
      throw e;
    }
  }

  async ticket(id: string, userId: string | null): Promise<TicketRow | null> {
    if (!isUuid(id)) return null;
    const rows = await this.q(`SELECT ${T_COLS} FROM tickets t WHERE t.id = $1 AND ($2::uuid IS NULL OR t.user_id = $2::uuid)`, [id, userId]);
    return rows[0] ? toTicket(rows[0]) : null;
  }
  async openChat(userId: string): Promise<TicketRow | null> {
    const rows = await this.q(`SELECT ${T_COLS} FROM tickets t WHERE t.user_id = $1 AND t.channel = 'chat' AND t.status <> 'closed'`, [userId]);
    return rows[0] ? toTicket(rows[0]) : null;
  }
  async ticketsOf(userId: string, limit = 100): Promise<TicketRow[]> {
    return (await this.q(`SELECT ${T_COLS} FROM tickets t WHERE t.user_id = $1 ORDER BY t.status = 'closed', t.updated_at DESC LIMIT $2`, [userId, limit])).map(toTicket);
  }
  /** Staff queue: open first (oldest waiting first), then recently closed. */
  async queue(f: { status?: TicketStatus | 'open'; channel?: TicketChannel; assignedTo?: string; userId?: string; limit?: number }): Promise<TicketRow[]> {
    const rows = await this.q(
      `SELECT ${T_COLS} FROM tickets t
       WHERE ($1::text IS NULL OR ($1 = 'open' AND t.status <> 'closed') OR t.status = $1)
         AND ($2::text IS NULL OR t.channel = $2) AND ($3::uuid IS NULL OR t.assigned_to = $3::uuid) AND ($4::uuid IS NULL OR t.user_id = $4::uuid)
       ORDER BY t.status = 'closed', CASE WHEN t.status = 'waiting_support' THEN 0 ELSE 1 END, t.updated_at LIMIT $5`,
      [f.status ?? null, f.channel ?? null, f.assignedTo && isUuid(f.assignedTo) ? f.assignedTo : null, f.userId && isUuid(f.userId) ? f.userId : null, Math.min(f.limit ?? 200, 500)]);
    return rows.map(toTicket);
  }

  /**
   * Adds a message and moves the status, in one statement. Refused (null) when the ticket is closed or — for a
   * customer — not theirs. A customer message → waiting_support; a staff answer → waiting_customer; a note keeps it.
   */
  async addMessage(m: { ticketId: string; userId: string | null; author: 'customer' | 'staff'; staffId: string | null; internal: boolean; bodySealed: string }): Promise<MessageRow | null> {
    if (!isUuid(m.ticketId)) return null;
    try {
      const rows = await this.q(
        `WITH t AS (
           UPDATE tickets SET updated_at = now(),
             status = CASE WHEN $5 THEN status WHEN $3 = 'customer' THEN 'waiting_support' ELSE 'waiting_customer' END,
             assigned_to = CASE WHEN $3 = 'staff' AND assigned_to IS NULL THEN $4::uuid ELSE assigned_to END
           WHERE id = $1 AND status <> 'closed' AND ($2::uuid IS NULL OR user_id = $2::uuid) RETURNING id)
         INSERT INTO ticket_messages (ticket_id, author, staff_id, internal, body_sealed)
         SELECT id, $3, $4::uuid, $5, $6 FROM t RETURNING *`,
        [m.ticketId, m.userId, m.author, m.staffId, m.internal, m.bodySealed]);
      return rows[0] ? toMessage(rows[0]) : null;
    } catch (e) {
      if (/closed ticket/.test(String((e as Error).message))) return null;
      throw e;
    }
  }
  async messages(ticketId: string, opts: { includeInternal: boolean; afterId?: number }): Promise<MessageRow[]> {
    return (await this.q(
      `SELECT * FROM ticket_messages WHERE ticket_id = $1 AND ($2 OR NOT internal) AND id > $3 ORDER BY id LIMIT 500`,
      [ticketId, opts.includeInternal, opts.afterId ?? 0])).map(toMessage);
  }
  async close(ticketId: string, userId: string | null, by: 'customer' | 'staff'): Promise<boolean> {
    if (!isUuid(ticketId)) return false;
    return (await this.q(
      `UPDATE tickets SET status = 'closed', closed_at = now(), closed_by = $3, updated_at = now()
       WHERE id = $1 AND status <> 'closed' AND ($2::uuid IS NULL OR user_id = $2::uuid) RETURNING id`, [ticketId, userId, by])).length === 1;
  }
  async assign(ticketId: string, staffId: string | null): Promise<boolean> {
    if (!isUuid(ticketId)) return false;
    return (await this.q(`UPDATE tickets SET assigned_to = $2::uuid WHERE id = $1 AND status <> 'closed' RETURNING id`, [ticketId, staffId])).length === 1;
  }
  /** Last message time per author: used for chat "staff is typing / last seen" and SLA badges. */
  async counts(): Promise<{ waiting: number; chats: number; unassigned: number }> {
    const r = (await this.q(
      `SELECT count(*) FILTER (WHERE status = 'waiting_support') AS waiting,
              count(*) FILTER (WHERE channel = 'chat' AND status <> 'closed') AS chats,
              count(*) FILTER (WHERE status <> 'closed' AND assigned_to IS NULL) AS unassigned
       FROM tickets WHERE status <> 'closed'`, []))[0]!;
    return { waiting: Number(r.waiting), chats: Number(r.chats), unassigned: Number(r.unassigned) };
  }

  /* ---------------- support PIN ---------------- */
  async pin(userId: string): Promise<PinRow | null> {
    const r = (await this.q(`SELECT pin_hash, failed, locked_until, set_at FROM support_pins WHERE user_id = $1`, [userId]))[0];
    return r ? { pinHash: String(r.pin_hash), failed: Number(r.failed), lockedUntil: dn(r.locked_until), setAt: d(r.set_at) } : null;
  }
  async setPin(userId: string, pinHash: string): Promise<void> {
    await this.q(
      `INSERT INTO support_pins (user_id, pin_hash) VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET pin_hash = EXCLUDED.pin_hash, failed = 0, locked_until = NULL, set_at = now() RETURNING user_id`, [userId, pinHash]);
  }
  /**
   * Reserves ONE PIN attempt before the (slow) hash check: at most `max` attempts can ever be in flight or used
   * before the lock, however many staff screens check at once. null = locked or no PIN.
   */
  async reservePinAttempt(userId: string, max: number): Promise<{ pinHash: string; attempt: number } | 'locked' | 'not_set'> {
    const r = (await this.q(
      `UPDATE support_pins SET failed = failed + 1
       WHERE user_id = $1 AND (locked_until IS NULL OR locked_until <= now()) AND failed < $2 RETURNING pin_hash, failed`, [userId, max]))[0];
    if (r) return { pinHash: String(r.pin_hash), attempt: Number(r.failed) };
    return (await this.pin(userId)) ? 'locked' : 'not_set';
  }
  async pinResult(userId: string, ok: boolean, lockMinutes: number, max: number): Promise<void> {
    if (ok) await this.q(`UPDATE support_pins SET failed = 0 WHERE user_id = $1 RETURNING user_id`, [userId]);
    else await this.q(
      `UPDATE support_pins SET locked_until = CASE WHEN failed >= $3 THEN now() + make_interval(mins => $2) ELSE locked_until END,
              failed = CASE WHEN failed >= $3 THEN 0 ELSE failed END
       WHERE user_id = $1 RETURNING user_id`, [userId, lockMinutes, max]);
  }
  async logPinCheck(userId: string, staffId: string, result: 'ok' | 'wrong' | 'locked' | 'not_set'): Promise<void> {
    await this.q(`INSERT INTO support_pin_checks (user_id, staff_id, result) VALUES ($1, $2, $3) RETURNING id`, [userId, staffId, result]);
  }
  async pinChecks(userId: string, limit = 10): Promise<{ result: string; at: Date }[]> {
    return (await this.q(`SELECT result, at FROM support_pin_checks WHERE user_id = $1 ORDER BY at DESC LIMIT $2`, [userId, limit])).map((r) => ({ result: String(r.result), at: d(r.at) }));
  }

  /** Email to the customer (outbox: sent by the mail worker, at most once per key). */
  async enqueueEmail(dedupeKey: string, payload: Record<string, unknown>): Promise<void> {
    await this.q(`INSERT INTO outbox (kind, dedupe_key, payload) VALUES ('email', $1, $2::jsonb) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`, [dedupeKey.slice(0, 200), JSON.stringify(payload)]);
  }
  async customer(userId: string): Promise<{ email: string; locale: string; antiPhishingCode: string | null } | null> {
    const r = (await this.q(`SELECT email, locale, anti_phishing_code FROM users WHERE id = $1`, [userId]))[0];
    return r ? { email: String(r.email), locale: String(r.locale), antiPhishingCode: (r.anti_phishing_code as string) ?? null } : null;
  }
}
