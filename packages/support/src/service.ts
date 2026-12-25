/**
 * SupportService: tickets, live chat and the support PIN — for customers and for back-office staff.
 *
 * Rules:
 *  - Messages and subjects are encrypted at rest (field cipher; the ticket id is bound in, so a sealed message
 *    cannot be moved to another ticket). Shown only as plain text, never as HTML or links.
 *  - A customer only ever reads and writes their own tickets; internal staff notes are never shown to them.
 *  - Limits: at most 5 open tickets, one open chat, 10 new tickets a day, 30 messages in 10 minutes.
 *  - Support PIN: 6 digits, not guessable, stored only as a scrypt hash. Staff can CHECK a PIN the caller says,
 *    never see it. 3 wrong → locked 1 hour (and the customer is told). Every check is logged and audited.
 * Errors are codes; the websites turn them into words.
 */
import { randomUUID } from 'node:crypto';
import { hashPassword, verifyPassword, DEFAULT_SCRYPT, type FieldCipher, type RateLimiter, type ScryptParams } from '@helogen/identity';
import { SupportRepo, TICKET_CATEGORIES, isUuid, type TicketRow, type TicketCategory, type TicketChannel, type MessageRow } from './repo.ts';
import { cleanMessage, cleanLine, checkPin, SUBJECT_MAX } from './text.ts';

export type SupportError = 'invalid' | 'not_found' | 'closed' | 'too_many' | 'chat_open' | 'limited' | 'weak_pin' | 'pin_mismatch' | 'reauth' | 'denied';
export type Result<T> = ({ ok: true } & T) | { ok: false; error: SupportError };
const fail = (error: SupportError) => ({ ok: false as const, error });

export const SUPPORT_LIMITS = {
  maxOpenTickets: 5,
  ticketsPerDay: { name: 'support-tickets', max: 10, windowMs: 24 * 60 * 60_000 },
  messagesPer10Min: { name: 'support-messages', max: 30, windowMs: 10 * 60_000 },
  // The chat window asks every 3 s (20 a minute); more than this is a script hammering the database.
  chatPollsPerMinute: { name: 'support-chat-poll', max: 40, windowMs: 60_000 },
  // One staff member checking many customers' PINs is how an insider would guess them: capped per hour.
  pinChecksPerStaffHour: { name: 'support-pin-staff', max: 30, windowMs: 60 * 60_000 },
  pinTries: 3,
  pinLockMinutes: 60,
} as const;

export interface SupportConfig {
  repo: SupportRepo;
  cipher: FieldCipher;
  limiter: RateLimiter;
  scrypt?: ScryptParams;
  /** Staff action log (the back office's hash-chained audit). */
  audit?: (staffId: string, action: string, target: string, details?: Record<string, unknown>) => Promise<unknown>;
}
export interface CustomerActor { userId: string }
export interface StaffActor { id: string; name: string; canSupport: boolean; canPin: boolean }

export interface Ticket { id: string; number: number; ref: string; userId: string; channel: TicketChannel; category: TicketCategory; subject: string; status: TicketRow['status']; assignedTo: string | null; createdAt: Date; updatedAt: Date; closedAt: Date | null; closedBy: TicketRow['closedBy'] }
export interface Message { id: number; author: MessageRow['author']; staffName?: string | null; staffId: string | null; internal: boolean; body: string; createdAt: Date }

export const ticketRef = (n: number) => `HX-${n}`;

export class SupportService {
  constructor(private readonly cfg: SupportConfig) {}
  private seal(ticketId: string, what: 'subject' | 'message', text: string) { return this.cfg.cipher.encrypt(text, `support:${ticketId}:${what}`); }
  private open(ticketId: string, what: 'subject' | 'message', sealed: string) {
    try { return this.cfg.cipher.decrypt(sealed, `support:${ticketId}:${what}`); } catch { return '[unreadable]'; }
  }
  private view(t: TicketRow): Ticket {
    const { subjectSealed: _s, ...rest } = t;
    return { ...rest, ref: ticketRef(t.number), subject: this.open(t.id, 'subject', t.subjectSealed) };
  }
  private msg(ticketId: string, m: MessageRow): Message {
    return { id: m.id, author: m.author, staffId: m.staffId, internal: m.internal, body: this.open(ticketId, 'message', m.bodySealed), createdAt: m.createdAt };
  }
  private async limit(kind: 'ticketsPerDay' | 'messagesPer10Min' | 'chatPollsPerMinute' | 'pinChecksPerStaffHour', subject: string) { return (await this.cfg.limiter.hit(SUPPORT_LIMITS[kind], subject)).allowed; }

  /* ================= customers ================= */
  async myTickets(a: CustomerActor): Promise<Ticket[]> { return (await this.cfg.repo.ticketsOf(a.userId)).map((t) => this.view(t)); }

  async openTicket(a: CustomerActor, input: { category?: unknown; subject?: unknown; message?: unknown }): Promise<Result<{ ticket: Ticket }>> {
    const category = TICKET_CATEGORIES.find((c) => c === input.category);
    const subject = cleanLine(input.subject, 3, SUBJECT_MAX);
    const body = cleanMessage(input.message);
    if (!category || !subject || !body) return fail('invalid');
    if (!(await this.limit('ticketsPerDay', a.userId))) return fail('limited');
    const id = randomUUID();
    const r = await this.cfg.repo.createTicket({ id, userId: a.userId, channel: 'ticket', category, subjectSealed: this.seal(id, 'subject', subject), bodySealed: this.seal(id, 'message', body), maxOpen: SUPPORT_LIMITS.maxOpenTickets });
    if (typeof r === 'string') return fail(r);
    return { ok: true, ticket: this.view(r) };
  }

  async ticket(a: CustomerActor, id: unknown): Promise<{ ticket: Ticket; messages: Message[] } | null> {
    if (!isUuid(id)) return null;
    const t = await this.cfg.repo.ticket(id, a.userId);
    if (!t) return null;
    return { ticket: this.view(t), messages: (await this.cfg.repo.messages(t.id, { includeInternal: false })).map((m) => this.msg(t.id, m)) };
  }

  async reply(a: CustomerActor, id: unknown, message: unknown): Promise<Result<{ message: Message }>> {
    const body = cleanMessage(message);
    if (!isUuid(id) || !body) return fail('invalid');
    if (!(await this.limit('messagesPer10Min', a.userId))) return fail('limited');
    const m = await this.cfg.repo.addMessage({ ticketId: id, userId: a.userId, author: 'customer', staffId: null, internal: false, bodySealed: this.seal(id, 'message', body) });
    if (!m) return (await this.cfg.repo.ticket(id, a.userId)) ? fail('closed') : fail('not_found');
    return { ok: true, message: this.msg(id, m) };
  }

  async closeTicket(a: CustomerActor, id: unknown): Promise<Result<object>> {
    if (!isUuid(id)) return fail('not_found');
    return (await this.cfg.repo.close(id, a.userId, 'customer')) ? { ok: true } : fail('not_found');
  }

  /* ---------------- live chat ---------------- */
  /** The customer's open chat, if any, with its messages after `afterId` (for polling). */
  async chat(a: CustomerActor, afterId = 0): Promise<{ ticket: Ticket; messages: Message[] } | null> {
    const t = await this.cfg.repo.openChat(a.userId);
    if (!t) return null;
    return { ticket: this.view(t), messages: (await this.cfg.repo.messages(t.id, { includeInternal: false, afterId: Number.isSafeInteger(afterId) && afterId > 0 ? afterId : 0 })).map((m) => this.msg(t.id, m)) };
  }
  /** The chat window's regular question "anything new?" — rate limited (null = slow down). */
  async chatPoll(a: CustomerActor, afterId: number): Promise<{ ticket: Ticket; messages: Message[] } | null | 'limited'> {
    if (!(await this.limit('chatPollsPerMinute', a.userId))) return 'limited';
    return this.chat(a, afterId);
  }

  /** Sends a chat message: into the open chat, or starts one. */
  async chatSend(a: CustomerActor, message: unknown): Promise<Result<{ ticketId: string; message: Message | null }>> {
    const body = cleanMessage(message, 1_000);
    if (!body) return fail('invalid');
    if (!(await this.limit('messagesPer10Min', a.userId))) return fail('limited');
    const open = await this.cfg.repo.openChat(a.userId);
    if (open) {
      const m = await this.cfg.repo.addMessage({ ticketId: open.id, userId: a.userId, author: 'customer', staffId: null, internal: false, bodySealed: this.seal(open.id, 'message', body) });
      return m ? { ok: true, ticketId: open.id, message: this.msg(open.id, m) } : fail('closed');
    }
    const id = randomUUID();
    const subject = [...body.replace(/\s+/g, ' ')].slice(0, 60).join('');
    const r = await this.cfg.repo.createTicket({ id, userId: a.userId, channel: 'chat', category: 'other', subjectSealed: this.seal(id, 'subject', subject.length >= 3 ? subject : 'Chat'), bodySealed: this.seal(id, 'message', body), maxOpen: SUPPORT_LIMITS.maxOpenTickets + 1 });
    if (r === 'chat_open') return this.chatSend(a, message); // another tab started it a moment ago
    if (typeof r === 'string') return fail(r);
    return { ok: true, ticketId: r.id, message: null };
  }

  /* ---------------- support PIN ---------------- */
  async pinStatus(a: CustomerActor) {
    const p = await this.cfg.repo.pin(a.userId);
    return { set: !!p, setAt: p?.setAt ?? null, lockedUntil: p?.lockedUntil && p.lockedUntil.getTime() > Date.now() ? p.lockedUntil : null, checks: await this.cfg.repo.pinChecks(a.userId, 5) };
  }
  /** `fresh`: the customer confirmed it is them in the last few minutes (the page checks the session). */
  async setPin(a: CustomerActor, pin: unknown, confirm: unknown, fresh: boolean): Promise<Result<object>> {
    if (!fresh) return fail('reauth');
    const c = checkPin(pin);
    if (c === 'format') return fail('invalid');
    if (c === 'weak') return fail('weak_pin');
    if (pin !== confirm) return fail('pin_mismatch');
    await this.cfg.repo.setPin(a.userId, await hashPassword(String(pin), this.cfg.scrypt ?? DEFAULT_SCRYPT));
    await this.notify(a.userId, 'support_pin_changed', `pin-set:${Date.now()}`);
    return { ok: true };
  }

  private async notify(userId: string, template: string, dedupe: string) {
    const u = await this.cfg.repo.customer(userId);
    if (u) await this.cfg.repo.enqueueEmail(`${template}:${userId}:${dedupe}`, { to: u.email, template, locale: u.locale, antiPhishingCode: u.antiPhishingCode, vars: {} });
  }

  /* ================= staff ================= */
  private staffOnly(s: StaffActor) { if (!s.canSupport) throw new Error('denied'); }

  async queue(s: StaffActor, f: { status?: 'open' | 'closed' | 'waiting_support' | 'waiting_customer'; channel?: TicketChannel; mine?: boolean; userId?: string } = {}): Promise<Ticket[]> {
    this.staffOnly(s);
    return (await this.cfg.repo.queue({ status: f.status ?? 'open', channel: f.channel, assignedTo: f.mine ? s.id : undefined, userId: f.userId })).map((t) => this.view(t));
  }
  async counts(s: StaffActor) { this.staffOnly(s); return this.cfg.repo.counts(); }

  async staffTicket(s: StaffActor, id: unknown, afterId = 0): Promise<{ ticket: Ticket; messages: Message[] } | null> {
    this.staffOnly(s);
    if (!isUuid(id)) return null;
    const t = await this.cfg.repo.ticket(id, null);
    if (!t) return null;
    if (afterId === 0) await this.cfg.audit?.(s.id, 'support.ticket_viewed', t.id, { number: t.number });
    return { ticket: this.view(t), messages: (await this.cfg.repo.messages(t.id, { includeInternal: true, afterId })).map((m) => this.msg(t.id, m)) };
  }

  async staffReply(s: StaffActor, id: unknown, message: unknown, internal: boolean): Promise<Result<{ message: Message }>> {
    this.staffOnly(s);
    const body = cleanMessage(message);
    if (!isUuid(id) || !body) return fail('invalid');
    const m = await this.cfg.repo.addMessage({ ticketId: id, userId: null, author: 'staff', staffId: s.id, internal, bodySealed: this.seal(id, 'message', body) });
    if (!m) return (await this.cfg.repo.ticket(id, null)) ? fail('closed') : fail('not_found');
    await this.cfg.audit?.(s.id, internal ? 'support.note' : 'support.reply', id, {});
    if (!internal) {
      const t = await this.cfg.repo.ticket(id, null);
      if (t && t.channel === 'ticket') await this.notify(t.userId, 'support_reply', `${id}:${m.id}`);
    }
    return { ok: true, message: this.msg(id, m) };
  }

  async staffClose(s: StaffActor, id: unknown): Promise<Result<object>> {
    this.staffOnly(s);
    if (!isUuid(id) || !(await this.cfg.repo.close(id, null, 'staff'))) return fail('not_found');
    await this.cfg.audit?.(s.id, 'support.closed', id, {});
    return { ok: true };
  }
  async assign(s: StaffActor, id: unknown, toMe: boolean): Promise<Result<object>> {
    this.staffOnly(s);
    if (!isUuid(id) || !(await this.cfg.repo.assign(id, toMe ? s.id : null))) return fail('not_found');
    await this.cfg.audit?.(s.id, toMe ? 'support.assigned' : 'support.unassigned', id, {});
    return { ok: true };
  }

  /**
   * Checks the PIN a caller says on the phone. The answer is only right / wrong / locked / not set.
   * One attempt is reserved in the database BEFORE the hash check, so parallel checks cannot exceed 3 tries.
   */
  async verifyPin(s: StaffActor, userId: unknown, pin: unknown): Promise<'ok' | 'wrong' | 'locked' | 'not_set' | 'invalid' | 'limited'> {
    if (!s.canPin) throw new Error('denied');
    if (!isUuid(userId) || typeof pin !== 'string' || !/^\d{6}$/.test(pin)) return 'invalid';
    if (!(await this.limit('pinChecksPerStaffHour', s.id))) {
      await this.cfg.audit?.(s.id, 'support.pin_check_limited', userId, {});
      return 'limited';
    }
    const slot = await this.cfg.repo.reservePinAttempt(userId, SUPPORT_LIMITS.pinTries);
    let result: 'ok' | 'wrong' | 'locked' | 'not_set';
    if (typeof slot === 'string') result = slot;
    else {
      const ok = await verifyPassword(pin, slot.pinHash, this.cfg.scrypt ?? DEFAULT_SCRYPT).then((v) => v.ok).catch(() => false);
      await this.cfg.repo.pinResult(userId, ok, SUPPORT_LIMITS.pinLockMinutes, SUPPORT_LIMITS.pinTries);
      result = ok ? 'ok' : slot.attempt >= SUPPORT_LIMITS.pinTries ? 'locked' : 'wrong';
      if (!ok && slot.attempt >= SUPPORT_LIMITS.pinTries) await this.notify(userId, 'support_pin_locked', `lock:${Math.floor(Date.now() / 60_000)}`);
    }
    await this.cfg.repo.logPinCheck(userId, s.id, result);
    await this.cfg.audit?.(s.id, 'support.pin_check', userId, { result });
    return result;
  }
}
