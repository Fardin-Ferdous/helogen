/**
 * Where messages go. Each sender has a timeout; the worker adds retries with back-off and a circuit breaker.
 *  - ResendEmail: resend.com HTTPS API (key and sender address from the vault: MAIL_API_KEY, MAIL_FROM). The outbox key
 *    is sent as Resend's Idempotency-Key, so a retry after a lost answer never sends twice.
 *  - Any SMS gateway with send(to, text), such as BulkSmsBdSender from @helogen/kyc (SMS_API_KEY, SMS_SENDER_ID).
 *  - DevLogEmail / DevLogSms: development only. They write the message to a local log file and refuse to exist in
 *    production, so a missing real sender can never silently drop customer mail.
 */
import { appendFileSync } from 'node:fs';

export interface EmailMessage { to: string; subject: string; text: string; html: string; idempotencyKey: string }
export interface EmailSender { readonly id: string; send(m: EmailMessage): Promise<void> }
export interface SmsSender { send(to: string, text: string): Promise<void> }

/** A refusal the provider will give again (bad address, bad request): no retry. */
export class PermanentSendError extends Error {}

export class ResendEmail implements EmailSender {
  readonly id = 'resend';
  constructor(private readonly cfg: { apiKey: string; from: string; fetchImpl?: typeof fetch; endpoint?: string; timeoutMs?: number }) {
    if (!/^re_[A-Za-z0-9_]{10,}$/.test(cfg.apiKey)) throw new Error('MAIL_API_KEY looks wrong (Resend keys start with re_)');
    if (!/^[^<>\r\n]{0,60}<?[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}>?$/i.test(cfg.from)) throw new Error('MAIL_FROM must be an address like "Helogen <no-reply@example.com>"');
  }
  async send(m: EmailMessage): Promise<void> {
    const res = await (this.cfg.fetchImpl ?? fetch)(this.cfg.endpoint ?? 'https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${this.cfg.apiKey}`, 'content-type': 'application/json', 'idempotency-key': m.idempotencyKey.slice(0, 256) },
      body: JSON.stringify({ from: this.cfg.from, to: [m.to], subject: m.subject, text: m.text, html: m.html }),
      signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 10_000), redirect: 'error',
    });
    if (res.ok) return;
    // 4xx other than rate limits and idempotency races will fail the same way again.
    if (res.status >= 400 && res.status < 500 && res.status !== 409 && res.status !== 429) throw new PermanentSendError(`email provider refused the message (${res.status})`);
    throw new Error(`email provider error (${res.status})`);
  }
}

const mask = (to: string) => (to.includes('@') ? `${to.slice(0, 2)}…@${to.split('@')[1]}` : `${to.slice(0, 4)}…${to.slice(-3)}`);

export class DevLogEmail implements EmailSender {
  readonly id = 'dev-log';
  constructor(private readonly cfg: { production: boolean; file?: string; print?: (s: string) => void }) {
    if (cfg.production) throw new Error('No email sender is set up (MAIL_PROVIDER, MAIL_API_KEY, MAIL_FROM). Development log is refused in production.');
  }
  async send(m: EmailMessage) {
    const line = `\n[dev-mail] ${new Date().toISOString()} → ${mask(m.to)}\nSubject: ${m.subject}\n${m.text}\n`;
    (this.cfg.print ?? console.log)(line);
    if (this.cfg.file) { try { appendFileSync(this.cfg.file, line); } catch { /* optional */ } }
  }
}

export class DevLogSms implements SmsSender {
  constructor(private readonly cfg: { production: boolean; file?: string; print?: (s: string) => void }) {
    if (cfg.production) throw new Error('No SMS gateway is set up (SMS_PROVIDER, SMS_API_KEY, SMS_SENDER_ID). Development log is refused in production.');
  }
  async send(to: string, text: string) {
    const line = `\n[dev-sms] ${new Date().toISOString()} → ${mask(to)}\n${text}\n`;
    (this.cfg.print ?? console.log)(line);
    if (this.cfg.file) { try { appendFileSync(this.cfg.file, line); } catch { /* optional */ } }
  }
}
