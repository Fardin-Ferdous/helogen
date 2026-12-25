/**
 * The notification worker (Step 17): sends the email and SMS rows of the outbox.
 *  - Claims due rows with a 2-minute lease (FOR UPDATE SKIP LOCKED), so several workers never send one row at once.
 *  - The outbox key is the provider's idempotency key, and a row is marked sent only once: duplicates are ignored.
 *  - Addresses are looked up when sending: the customer's email from users, the phone from the KYC profile (sealed;
 *    only a verified phone). The outbox holds no phone number, and the values (links with tokens) are removed once sent.
 *  - Failure: tried again after 1, 2, 4 … 128 minutes (8 tries, about 4 hours), then marked failed for staff to see.
 *    A refusal that will repeat (no verified phone, unknown template, bad address) fails at once.
 *  - A channel whose provider keeps failing is paused for a minute (circuit breaker); its rows simply wait.
 *  - Nothing about the message (address, text, values) is logged; last_error holds only a short reason.
 */
import type { Query } from '@helogen/identity';
import { render, RenderError } from './render.ts';
import { templateDef, LOCALES, type Channel, type Locale, type TemplateText } from './templates.ts';
import { PermanentSendError, type EmailSender, type SmsSender } from './senders.ts';

export const MAX_TRIES = 8;
export const LEASE_SECONDS = 120;
export const backoffMinutes = (attempts: number) => Math.min(128, 2 ** Math.max(0, attempts - 1));

export interface NotifyConfig {
  query: Query;
  email: EmailSender;
  sms: SmsSender | null;
  /** The verified phone of a customer (E.164), or null. */
  phoneOf(userId: string): Promise<string | null>;
  siteOrigin: string;
  breaker?: { threshold?: number; pauseMs?: number; now?: () => number };
}

export interface RunResult { sent: number; retry: number; failed: number }

class Pause {
  private fails = 0;
  private until = 0;
  constructor(private readonly o: { threshold?: number; pauseMs?: number; now?: () => number } = {}) {}
  private get now() { return (this.o.now ?? Date.now)(); }
  get open() { return this.now < this.until; }
  ok() { this.fails = 0; this.until = 0; }
  fail() { if (++this.fails >= (this.o.threshold ?? 5)) { this.until = this.now + (this.o.pauseMs ?? 60_000); this.fails = 0; } }
}

const short = (e: unknown) => (e instanceof Error ? e.message : 'send failed').replace(/[\r\n]/g, ' ').slice(0, 200);

export class NotifyWorker {
  private readonly pause: Record<Channel, Pause>;
  private cache: { at: number; rows: Map<string, TemplateText> } | null = null;
  constructor(private readonly cfg: NotifyConfig) {
    this.pause = { email: new Pause(cfg.breaker), sms: new Pause(cfg.breaker) };
  }

  private async overrides(): Promise<Map<string, TemplateText>> {
    if (this.cache && Date.now() - this.cache.at < 30_000) return this.cache.rows;
    const rows = await this.cfg.query(`SELECT scope, subject, body FROM notification_templates`, []);
    const map = new Map(rows.map((r) => [String(r.scope), { subject: r.subject == null ? undefined : String(r.subject), body: String(r.body) }]));
    this.cache = { at: Date.now(), rows: map };
    return map;
  }

  /** Sends up to `limit` due messages. */
  async run(limit = 20): Promise<RunResult> {
    const out: RunResult = { sent: 0, retry: 0, failed: 0 };
    const kinds = (['email', 'sms'] as Channel[]).filter((k) => !this.pause[k].open && (k === 'email' || this.cfg.sms));
    if (!kinds.length) return out;
    const rows = await this.cfg.query(
      `UPDATE outbox o SET locked_until = now() + make_interval(secs => ${LEASE_SECONDS}), attempts = o.attempts + 1
       WHERE o.id IN (SELECT id FROM outbox WHERE kind = ANY($1::text[]) AND sent_at IS NULL AND failed_at IS NULL AND next_attempt_at <= now()
                        AND (locked_until IS NULL OR locked_until < now()) ORDER BY next_attempt_at, id LIMIT $2 FOR UPDATE SKIP LOCKED)
       RETURNING o.id, o.kind, o.dedupe_key, o.user_id, o.payload, o.attempts`, [kinds, Math.max(1, Math.min(100, limit))]);
    for (const r of rows) {
      const res = await this.one(r);
      out[res]++;
    }
    return out;
  }

  private async one(r: Record<string, unknown>): Promise<keyof RunResult> {
    const id = String(r.id);
    const kind = String(r.kind) as Channel;
    const attempts = Number(r.attempts);
    const payload = (r.payload ?? {}) as Record<string, unknown>;
    try {
      const template = String(payload.template ?? '');
      if (!templateDef(template)) throw new PermanentSendError('unknown template');
      const vars = (payload.vars && typeof payload.vars === 'object' ? payload.vars : {}) as Record<string, unknown>;
      const userId = r.user_id ? String(r.user_id) : null;
      const user = userId ? (await this.cfg.query(`SELECT email, locale, anti_phishing_code FROM users WHERE id = $1`, [userId]))[0] : undefined;
      const lc = String(payload.locale ?? user?.locale ?? 'en');
      const locale: Locale = (LOCALES as readonly string[]).includes(lc) ? (lc as Locale) : 'en';
      const override = (await this.overrides()).get(`${template}:${kind}:${locale}`) ?? null;
      const key = `hg-${String(r.dedupe_key)}`;
      if (kind === 'email') {
        const to = String(payload.to ?? user?.email ?? '');
        if (!/^[^\s@]+@[^\s@]+$/.test(to)) throw new PermanentSendError('no email address');
        const code = (payload.antiPhishingCode ?? user?.anti_phishing_code ?? null) as string | null;
        const m = render(template, 'email', locale, vars, { siteOrigin: this.cfg.siteOrigin, antiPhishingCode: code, override });
        await this.guarded('email', () => this.cfg.email.send({ to, subject: m.subject, text: m.text, html: m.html, idempotencyKey: key }));
      } else {
        if (!userId || !this.cfg.sms) throw new PermanentSendError('no SMS sender');
        const phone = await this.cfg.phoneOf(userId);
        if (!phone) throw new PermanentSendError('no verified phone');
        const m = render(template, 'sms', locale, vars, { siteOrigin: this.cfg.siteOrigin, override });
        const sms = this.cfg.sms;
        await this.guarded('sms', () => sms.send(phone, m.text));
      }
      await this.cfg.query(`UPDATE outbox SET sent_at = now(), locked_until = NULL, last_error = NULL, payload = payload - 'vars' WHERE id = $1 AND sent_at IS NULL AND failed_at IS NULL`, [id]);
      return 'sent';
    } catch (e) {
      const permanent = e instanceof PermanentSendError || e instanceof RenderError;
      if (permanent || attempts >= MAX_TRIES) {
        await this.cfg.query(`UPDATE outbox SET failed_at = now(), locked_until = NULL, last_error = $2 WHERE id = $1 AND sent_at IS NULL`, [id, short(e)]);
        return 'failed';
      }
      await this.cfg.query(`UPDATE outbox SET locked_until = NULL, last_error = $2, next_attempt_at = now() + make_interval(mins => $3::int) WHERE id = $1 AND sent_at IS NULL`, [id, short(e), backoffMinutes(attempts)]);
      return 'retry';
    }
  }

  private async guarded(ch: Channel, fn: () => Promise<void>) {
    try { await fn(); this.pause[ch].ok(); } catch (e) { if (!(e instanceof PermanentSendError)) this.pause[ch].fail(); throw e; }
  }
}

/* ---------------- staff views (no addresses or message text) ---------------- */

export interface QueueSummary { kind: Channel; waiting: number; failed: number; sentToday: number }
export interface FailedMessage { id: string; kind: Channel; template: string; attempts: number; reason: string | null; createdAt: Date; failedAt: Date }

export async function queueSummary(q: Query): Promise<QueueSummary[]> {
  const rows = await q(
    `SELECT k.kind,
            (SELECT count(*) FROM outbox o WHERE o.kind = k.kind AND o.sent_at IS NULL AND o.failed_at IS NULL)::int AS waiting,
            (SELECT count(*) FROM outbox o WHERE o.kind = k.kind AND o.failed_at IS NOT NULL)::int AS failed,
            (SELECT count(*) FROM outbox o WHERE o.kind = k.kind AND o.sent_at > now() - interval '24 hours')::int AS sent
     FROM (VALUES ('email'), ('sms')) k(kind)`, []);
  return rows.map((r) => ({ kind: String(r.kind) as Channel, waiting: Number(r.waiting), failed: Number(r.failed), sentToday: Number(r.sent) }));
}

export async function failedMessages(q: Query, limit = 50): Promise<FailedMessage[]> {
  const rows = await q(`SELECT id, kind, payload->>'template' AS template, attempts, last_error, created_at, failed_at FROM outbox
                        WHERE kind IN ('email', 'sms') AND failed_at IS NOT NULL ORDER BY failed_at DESC, id DESC LIMIT $1`, [Math.max(1, Math.min(200, limit))]);
  return rows.map((r) => ({ id: String(r.id), kind: String(r.kind) as Channel, template: String(r.template ?? ''), attempts: Number(r.attempts), reason: r.last_error ? String(r.last_error) : null, createdAt: new Date(String(r.created_at)), failedAt: new Date(String(r.failed_at)) }));
}

/** Staff: send a failed message again (it gets a fresh set of tries). */
export async function retryMessage(q: Query, id: string): Promise<boolean> {
  if (!/^\d{1,18}$/.test(id)) return false;
  return (await q(`UPDATE outbox SET failed_at = NULL, attempts = 0, next_attempt_at = now(), locked_until = NULL, last_error = NULL
                   WHERE id = $1 AND kind IN ('email', 'sms') AND failed_at IS NOT NULL AND sent_at IS NULL RETURNING id`, [id])).length === 1;
}
