/**
 * Payouts (platform brief Step 11): how an approved withdrawal's money actually reaches the customer.
 *
 *  - The database writes one payout per approved withdrawal that has a payout channel (migration 0035), in the same
 *    transaction as the approval, so none is ever lost.
 *  - PayoutService.run() sends queued payouts through the provider for their channel, with the payout's own
 *    idempotency key, a timeout and circuit breaker, and growing waits; after 8 failed tries a payout is held for staff.
 *  - PayoutService.check() reads the result back from the provider. A webhook only makes this happen sooner: its
 *    signature, time and event id are checked, and its body is never trusted for the amount or the result.
 *  - Order: payout sent -> withdrawal sent; payout completed -> withdrawal completed (ledger moves the held money to the
 *    provider's clearing account); payout failed -> withdrawal rejected (money back to the customer). repair() finishes
 *    any second half that a crash left undone.
 *  - The customer's destination is sealed on the withdrawal and opened only for the provider call.
 *
 * Only sandbox providers exist (no money moves; refused in production). Real ones are one class each with this
 * interface, once the owner has the provider accounts (see REPORT.md).
 */
import { createHmac, randomBytes } from 'node:crypto';
import type { Query } from '@helogen/identity';
import type { LedgerRepo } from './repo.ts';
import { signWebhook, verifySignedWebhook } from './psp.ts';

export type PayoutChannel = 'bank' | 'card' | 'bkash' | 'nagad' | 'crypto';
export const PAYOUT_CHANNELS: readonly PayoutChannel[] = ['bank', 'card', 'bkash', 'nagad', 'crypto'];
export const CHANNEL_NAMES: Record<PayoutChannel, string> = { bank: 'Bank transfer', card: 'Card', bkash: 'bKash', nagad: 'Nagad', crypto: 'Crypto' };

export interface PayoutRequest { key: string; channel: PayoutChannel; amountMinor: bigint; currency: string; destination: string | null; reference: string }
export interface PayoutTruth { ref: string; status: 'pending' | 'completed' | 'failed'; amountMinor: bigint; currency: string; reason?: string }
export interface PayoutProvider {
  /** Lower-case id; also names the provider's clearing account in the ledger. */
  readonly id: string;
  readonly channel: PayoutChannel;
  readonly label: string;
  /** Moves real money. Only live providers may run on the production site. */
  readonly live: boolean;
  readonly currencies: readonly string[];
  /** Must return the first answer again for a key it has seen. Throw PayoutRefusedError for a refusal that will not change. */
  send(r: PayoutRequest): Promise<{ ref: string }>;
  status(ref: string): Promise<PayoutTruth | null>;
  /** Event id and payout ref if signature and time are right; null otherwise. */
  verifyWebhook(rawBody: string, headers: { signature: string | null; timestamp: string | null }, nowMs: number): { eventId: string; ref: string } | null;
}
export class PayoutRefusedError extends Error {}

/* ---------------- destinations ---------------- */
export const PAYOUT_MESSAGES = {
  empty: 'Enter where we should send the money.',
  mobile: 'Enter your 11-digit mobile number, like 01712345678.',
  wallet: 'Enter a wallet address (0x… or T…).',
  bank: 'Enter bank name, branch and account number (letters, numbers, spaces).',
  account: 'Add your account number.',
} as const;
const EVM = /^0x[0-9a-fA-F]{40}$/;
const TRON = /^T[1-9A-HJ-NP-Za-km-z]{33}$/;
/** What the customer typed as "Pay to" for a channel: the value to seal and a masked hint, or a message. Cards need nothing. */
export function cleanDestination(channel: PayoutChannel, raw: unknown): { value: string; hint: string } | null | string {
  if (channel === 'card') return null;
  const s = typeof raw === 'string' ? raw.normalize('NFKC').trim().replace(/\s+/g, ' ') : '';
  if (!s) return PAYOUT_MESSAGES.empty;
  if (channel === 'bkash' || channel === 'nagad') {
    const n = s.replace(/[\s-]/g, '').replace(/^\+?880/, '0');
    if (!/^01[3-9]\d{8}$/.test(n)) return PAYOUT_MESSAGES.mobile;
    return { value: n, hint: `${CHANNEL_NAMES[channel]} •••${n.slice(-4)}` };
  }
  if (channel === 'crypto') {
    if (!(EVM.test(s) && !/^0x0{40}$/i.test(s)) && !TRON.test(s)) return PAYOUT_MESSAGES.wallet;
    return { value: s, hint: `${s.slice(0, 6)}…${s.slice(-4)}` };
  }
  // Bank: bank name, branch and account number in one line (staff check the name matches the verified customer).
  if (s.length < 8 || s.length > 120 || !/^[\p{L}\p{N} .,/()&'-]+$/u.test(s)) return PAYOUT_MESSAGES.bank;
  const digits = s.replace(/\D/g, '');
  if (digits.length < 6) return PAYOUT_MESSAGES.account;
  return { value: s, hint: `Bank •••${digits.slice(-4)}` };
}

/** Which payout channel can pay back a deposit method (null: none). */
export function channelForMethod(m: { id: string; kind: string; name: string }): PayoutChannel | null {
  if (m.kind === 'card') return 'card';
  if (m.kind === 'crypto') return 'crypto';
  if (m.kind === 'bank') return 'bank';
  if (m.kind === 'ewallet') return /bkash/i.test(`${m.id} ${m.name}`) ? 'bkash' : /nagad/i.test(`${m.id} ${m.name}`) ? 'nagad' : null;
  return null;
}

/* ---------------- sandbox ---------------- */
type Mode = 'ok' | 'down' | 'refuse' | 'fail';
/** Sandbox payout provider: records the request, "pays" it after a few seconds, signs webhooks. No money moves. Refused in production. */
export class SandboxPayoutProvider implements PayoutProvider {
  readonly id: string;
  readonly label: string;
  readonly live = false;
  readonly currencies = ['USD', 'EUR', 'GBP', 'BDT'] as const;
  private readonly byKey = new Map<string, string>();
  private readonly payouts = new Map<string, { amountMinor: bigint; currency: string; at: number; fail: boolean; destination: string | null }>();
  constructor(readonly channel: PayoutChannel, private readonly opts: { secret: string; settleMs?: number; mode?: (r: PayoutRequest) => Mode; now?: () => number }) {
    if (opts.secret.length < 32) throw new Error('sandbox payout secret must be at least 32 characters');
    this.id = `sandbox_${channel}`;
    this.label = `Sandbox ${CHANNEL_NAMES[channel]} (no real money)`;
  }
  private get now() { return (this.opts.now ?? Date.now)(); }
  async send(r: PayoutRequest) {
    const prior = this.byKey.get(r.key);
    if (prior) return { ref: prior };
    const mode = this.opts.mode?.(r) ?? 'ok';
    if (mode === 'down') throw new Error(`sandbox ${this.channel} provider is not answering`);
    if (mode === 'refuse') throw new PayoutRefusedError(`sandbox ${this.channel} provider refused this payout`);
    if (!this.currencies.includes(r.currency as never)) throw new PayoutRefusedError(`${this.label} does not pay ${r.currency}`);
    const ref = `sbx_${this.channel}_${randomBytes(10).toString('hex')}`;
    this.byKey.set(r.key, ref);
    this.payouts.set(ref, { amountMinor: r.amountMinor, currency: r.currency, at: this.now, fail: mode === 'fail', destination: r.destination });
    return { ref };
  }
  async status(ref: string): Promise<PayoutTruth | null> {
    const p = this.payouts.get(ref);
    if (!p) return null;
    const done = this.now - p.at >= (this.opts.settleMs ?? 5_000);
    return { ref, status: !done ? 'pending' : p.fail ? 'failed' : 'completed', amountMinor: p.amountMinor, currency: p.currency, ...(done && p.fail ? { reason: 'The receiving account refused the money' } : {}) };
  }
  verifyWebhook(rawBody: string, headers: { signature: string | null; timestamp: string | null }, nowMs: number) {
    const e = verifySignedWebhook(this.opts.secret, rawBody, headers, nowMs);
    return e && (e.type === 'payout.completed' || e.type === 'payout.failed') ? { eventId: e.eventId, ref: e.ref } : null;
  }
  /** For tests and the dev page: the signed webhook the provider would send. */
  webhook(ref: string, nowMs = this.now) {
    const p = this.payouts.get(ref);
    const body = JSON.stringify({ eventId: `ev_${randomBytes(10).toString('hex')}`, type: p?.fail ? 'payout.failed' : 'payout.completed', ref });
    const timestamp = String(Math.floor(nowMs / 1000));
    return { body, headers: { signature: signWebhook(this.opts.secret, timestamp, body), timestamp } };
  }
  /** For tests: the destination the provider received. */
  destinationOf(ref: string) { return this.payouts.get(ref)?.destination ?? null; }
}
/** A stable sandbox secret derived from a server secret (never stored). */
export const sandboxPayoutSecret = (serverSecret: string) => createHmac('sha256', serverSecret).update('sandbox-payout-v1').digest('hex');

/* ---------------- service ---------------- */
/** Provider id of payouts staff pay by hand in a batch (Step 15). No provider may use it. */
export const OFFLINE = 'offline';
const REF = /^[A-Za-z0-9._:-]{1,100}$/;
const cleanMsg = (e: unknown) => (e instanceof Error ? e.message : 'payout call failed').replace(/[^\x20-\x7e]/g, ' ').slice(0, 200);
export interface PayoutRunResult { sent: number; held: number; failed: number; retry: number; waiting: number }

export class PayoutService {
  private readonly byChannel = new Map<PayoutChannel, PayoutProvider>();
  private readonly byId = new Map<string, PayoutProvider>();
  constructor(private readonly cfg: {
    query: Query; ledger: LedgerRepo; providers: readonly PayoutProvider[]; production: boolean;
    breaker: { call<T>(fn: () => Promise<T>): Promise<T> };
    /** Opens a destination sealed for this customer; null if it cannot. */
    unseal(sealed: string, userId: string): string | null;
    maxAttempts?: number;
    /** How long after sending (or the last look) to ask the provider again. */
    checkAfterMs?: number;
  }) {
    for (const p of cfg.providers) {
      if (cfg.production && !p.live) throw new Error(`${p.label} cannot run on the production site`);
      if (p.id === OFFLINE) throw new Error('"offline" is kept for payouts staff pay by hand');
      if (!this.byChannel.has(p.channel)) this.byChannel.set(p.channel, p);
      this.byId.set(p.id, p);
    }
  }
  channels(): PayoutChannel[] { return [...this.byChannel.keys()]; }
  provider(id: string) { return this.byId.get(id) ?? null; }

  private event(payoutId: string, kind: string, detail = '', staffId: string | null = null) {
    return this.cfg.query(`INSERT INTO payout_events (payout_id, kind, detail, staff_id) VALUES ($1, $2, $3, $4)`, [payoutId, kind, detail.slice(0, 200), staffId]);
  }

  /** Sends queued payouts that are due. Safe in several workers at once (the provider dedupes by key; updates are guarded). */
  async run(limit = 20): Promise<PayoutRunResult> {
    const q = this.cfg.query;
    const out: PayoutRunResult = { sent: 0, held: 0, failed: 0, retry: 0, waiting: 0 };
    const rows = await q(
      `SELECT p.id, p.withdrawal_id, p.channel, p.amount_minor::text AS amount, p.currency, p.idempotency_key, p.attempts, w.user_id, w.destination_sealed
       FROM payouts p JOIN withdrawals w ON w.id = p.withdrawal_id WHERE p.status = 'queued' AND p.next_try_at <= now() ORDER BY p.created_at LIMIT $1`, [limit]);
    for (const r of rows) {
      const id = String(r.id);
      const wid = String(r.withdrawal_id);
      const channel = r.channel as PayoutChannel;
      const provider = this.byChannel.get(channel);
      if (!provider) {
        // Step 15: nobody can send it, so staff see it now: pay it by hand in a batch, or Try again once a provider is connected.
        if (await this.hold(id, `No ${CHANNEL_NAMES[channel]} payout provider is connected. Pay it by hand in a batch, or try again later.`)) out.waiting++;
        continue;
      }
      const amountMinor = BigInt(String(r.amount));
      let destination: string | null = null;
      if (channel !== 'card') {
        destination = r.destination_sealed ? this.cfg.unseal(String(r.destination_sealed), String(r.user_id)) : null;
        if (!destination) { if (await this.hold(id, 'The destination could not be read. Reject this withdrawal so the money goes back.')) out.held++; continue; }
      }
      const attempts = Number(r.attempts) + 1;
      try {
        const res = await this.cfg.breaker.call(() => provider.send({ key: String(r.idempotency_key), channel, amountMinor, currency: String(r.currency), destination, reference: wid.slice(0, 8) }));
        if (!REF.test(res.ref)) throw new Error('the provider answered with an unreadable reference');
        const ok = await q(`UPDATE payouts SET status = 'sent', provider = $2, provider_ref = $3, sent_at = now(), attempts = $4, last_error = NULL WHERE id = $1 AND status = 'queued' RETURNING id`,
          [id, provider.id, res.ref, attempts]);
        if (!ok.length) continue;
        await this.cfg.ledger.withdrawalSent(wid, res.ref);
        await this.event(id, 'sent', `${provider.id} ${res.ref}`);
        out.sent++;
      } catch (e) {
        if (e instanceof PayoutRefusedError) {
          if (await this.failPayout(id, wid, cleanMsg(e), attempts)) out.failed++;
        } else if (attempts >= (this.cfg.maxAttempts ?? 8)) {
          if (await this.hold(id, cleanMsg(e), attempts)) out.held++;
        } else {
          await q(`UPDATE payouts SET attempts = $2, last_error = $3, next_try_at = now() + make_interval(secs => $4) WHERE id = $1 AND status = 'queued'`, [id, attempts, cleanMsg(e), Math.min(300, 2 ** attempts)]);
          await this.event(id, 'retry', cleanMsg(e));
          out.retry++;
        }
      }
    }
    return out;
  }

  private async hold(id: string, reason: string, attempts?: number): Promise<boolean> {
    const ok = await this.cfg.query(`UPDATE payouts SET status = 'held', last_error = $2, attempts = coalesce($3, attempts) WHERE id = $1 AND status = 'queued' RETURNING id`, [id, reason.slice(0, 200), attempts ?? null]);
    if (ok.length) await this.event(id, 'held', reason);
    return ok.length > 0;
  }
  private async failPayout(id: string, wid: string, reason: string, attempts?: number): Promise<boolean> {
    const ok = await this.cfg.query(`UPDATE payouts SET status = 'failed', last_error = $2, attempts = coalesce($3, attempts), done_at = now() WHERE id = $1 AND status IN ('queued', 'sent') RETURNING id`,
      [id, reason.slice(0, 200), attempts ?? null]);
    if (!ok.length) return false;
    await this.event(id, 'failed', reason);
    await this.cfg.ledger.releaseWithdrawal(wid, 'rejected', { reason: `Payout failed: ${reason}`.slice(0, 200) });
    return true;
  }

  /** Asks the provider about sent payouts (oldest look first) and finishes those it has paid or refused. */
  async check(limit = 50): Promise<{ completed: number; failed: number; pending: number }> {
    const out = { completed: 0, failed: 0, pending: 0 };
    const rows = await this.cfg.query(
      `SELECT id FROM payouts WHERE status = 'sent' AND provider <> 'offline' AND coalesce(checked_at, sent_at) <= now() - make_interval(secs => $2) ORDER BY checked_at NULLS FIRST, sent_at LIMIT $1`,
      [limit, (this.cfg.checkAfterMs ?? 20_000) / 1000]);
    for (const r of rows) {
      const s = await this.settle(String(r.id));
      if (s === 'completed') out.completed++; else if (s === 'failed') out.failed++; else out.pending++;
    }
    return out;
  }

  /** Reads one sent payout's result from its provider (the only source of truth) and applies it. */
  private async settle(id: string): Promise<'completed' | 'failed' | 'pending' | 'skipped'> {
    const q = this.cfg.query;
    const r = (await q(`SELECT p.id, p.withdrawal_id, p.provider, p.provider_ref, p.amount_minor::text AS amount, p.currency, p.status FROM payouts p WHERE p.id = $1`, [id]))[0];
    if (!r || r.status !== 'sent') return 'skipped';
    const provider = this.byId.get(String(r.provider));
    if (!provider) return 'skipped';
    let truth: PayoutTruth | null;
    try { truth = await this.cfg.breaker.call(() => provider.status(String(r.provider_ref))); } catch (e) {
      await q(`UPDATE payouts SET checked_at = now(), last_error = $2 WHERE id = $1 AND status = 'sent'`, [id, cleanMsg(e)]);
      return 'pending';
    }
    const amount = BigInt(String(r.amount));
    if (!truth || truth.ref !== r.provider_ref || truth.status === 'pending') {
      await q(`UPDATE payouts SET checked_at = now() WHERE id = $1 AND status = 'sent'`, [id]);
      return 'pending';
    }
    if (truth.amountMinor !== amount || truth.currency !== r.currency) {
      await q(`UPDATE payouts SET checked_at = now(), last_error = 'The provider reports a different amount. Check with the provider before anything else.' WHERE id = $1 AND status = 'sent'`, [id]);
      return 'pending';
    }
    const wid = String(r.withdrawal_id);
    if (truth.status === 'failed') return (await this.failPayout(id, wid, truth.reason ?? 'Payout failed at the provider')) ? 'failed' : 'skipped';
    const ok = await q(`UPDATE payouts SET status = 'completed', checked_at = now(), last_error = NULL, done_at = now() WHERE id = $1 AND status = 'sent' RETURNING id`, [id]);
    if (!ok.length) return 'skipped';
    await this.event(id, 'completed', provider.id);
    await this.cfg.ledger.ensureClearing(provider.id, String(r.currency));
    await this.cfg.ledger.completeWithdrawal(wid, { amountMinor: amount, currency: String(r.currency), providerRef: String(r.provider_ref), payoutProvider: provider.id });
    return 'completed';
  }

  /** Finishes the withdrawal half that a crash between two steps left undone. Safe to run any time. */
  async repair(limit = 100): Promise<number> {
    const q = this.cfg.query;
    let n = 0;
    for (const r of await q(`SELECT p.withdrawal_id, p.provider_ref FROM payouts p JOIN withdrawals w ON w.id = p.withdrawal_id WHERE p.status = 'sent' AND w.status = 'approved' LIMIT $1`, [limit])) {
      if (await this.cfg.ledger.withdrawalSent(String(r.withdrawal_id), String(r.provider_ref))) n++;
    }
    for (const r of await q(`SELECT p.withdrawal_id, p.provider, p.provider_ref, p.amount_minor::text AS amount, p.currency FROM payouts p JOIN withdrawals w ON w.id = p.withdrawal_id
                             WHERE p.status = 'completed' AND w.status = 'sent' LIMIT $1`, [limit])) {
      await this.cfg.ledger.ensureClearing(String(r.provider), String(r.currency));
      if (await this.cfg.ledger.completeWithdrawal(String(r.withdrawal_id), { amountMinor: BigInt(String(r.amount)), currency: String(r.currency), providerRef: String(r.provider_ref), payoutProvider: String(r.provider) })) n++;
    }
    for (const r of await q(`SELECT p.withdrawal_id, p.last_error FROM payouts p JOIN withdrawals w ON w.id = p.withdrawal_id WHERE p.status = 'failed' AND w.status IN ('approved', 'sent') LIMIT $1`, [limit])) {
      if (await this.cfg.ledger.releaseWithdrawal(String(r.withdrawal_id), 'rejected', { reason: `Payout failed: ${String(r.last_error ?? '')}`.slice(0, 200) })) n++;
    }
    return n;
  }

  /** A provider's webhook: signature, time and event id checked; then the result is read from the provider itself. */
  async handleWebhook(providerId: string, rawBody: string, headers: { signature: string | null; timestamp: string | null }, nowMs = Date.now()): Promise<'ok' | 'rejected' | 'duplicate' | 'ignored'> {
    const provider = this.byId.get(providerId);
    if (!provider) return 'rejected';
    const ev = provider.verifyWebhook(rawBody, headers, nowMs);
    if (!ev) return 'rejected';
    const fresh = await this.cfg.query(`INSERT INTO webhook_events (provider, event_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING 1`, [`payout:${provider.id}`, ev.eventId]);
    if (!fresh.length) return 'duplicate';
    const p = (await this.cfg.query(`SELECT id FROM payouts WHERE provider = $1 AND provider_ref = $2`, [provider.id, ev.ref]))[0];
    if (!p) return 'ignored';
    await this.event(String(p.id), 'webhook', ev.eventId);
    await this.settle(String(p.id));
    return 'ok';
  }

  /** Staff: send a held payout again (after the cause is fixed). The admin action checks permission and audits. */
  async retry(payoutId: string, staffId: string): Promise<boolean> { return retryPayout(this.cfg.query, payoutId, staffId); }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Staff "Try again" on a held payout. */
export async function retryPayout(q: Query, payoutId: string, staffId: string): Promise<boolean> {
  if (!UUID.test(payoutId) || !UUID.test(staffId)) return false;
  const ok = await q(`UPDATE payouts SET status = 'queued', attempts = 0, next_try_at = now(), last_error = NULL, retried_by = $2 WHERE id = $1 AND status = 'held' RETURNING id`, [payoutId, staffId]);
  if (ok.length) await q(`INSERT INTO payout_events (payout_id, kind, staff_id) VALUES ($1, 'retried', $2)`, [payoutId, staffId]);
  return ok.length > 0;
}

/** Numbers per provider channel and the payouts that need staff, for the Payout providers page. */
export async function payoutOverview(q: Query, limit = 50) {
  const [counts, attention] = await Promise.all([
    q(`SELECT channel, status, count(*)::int AS n, min(created_at) AS oldest FROM payouts GROUP BY channel, status`, []),
    q(`SELECT p.id, p.withdrawal_id, p.channel, p.status, p.provider, p.amount_minor::text AS amount, p.currency, p.attempts, p.last_error, p.created_at, p.sent_at, w.destination_hint, w.user_id
       FROM payouts p JOIN withdrawals w ON w.id = p.withdrawal_id
       WHERE p.status = 'held' OR (p.status = 'queued' AND p.last_error IS NOT NULL) OR (p.status = 'sent' AND p.last_error IS NOT NULL) OR (p.status = 'sent' AND p.sent_at < now() - interval '1 day')
       ORDER BY p.created_at LIMIT $1`, [limit]),
  ]);
  const byChannel = new Map<string, Record<string, number> & { oldestQueued?: Date }>();
  for (const c of counts) {
    const m = byChannel.get(String(c.channel)) ?? {};
    m[String(c.status)] = Number(c.n);
    if (c.status === 'queued' && c.oldest) m.oldestQueued = new Date(String(c.oldest));
    byChannel.set(String(c.channel), m);
  }
  return {
    channels: PAYOUT_CHANNELS.map((ch) => { const m = byChannel.get(ch) ?? {}; return { channel: ch, queued: m.queued ?? 0, sent: m.sent ?? 0, completed: m.completed ?? 0, failed: m.failed ?? 0, held: m.held ?? 0, cancelled: m.cancelled ?? 0, oldestQueued: m.oldestQueued ?? null }; }),
    attention: attention.map((r) => ({
      id: String(r.id), withdrawalId: String(r.withdrawal_id), channel: r.channel as PayoutChannel, status: String(r.status), provider: r.provider ? String(r.provider) : null,
      amountMinor: BigInt(String(r.amount)), currency: String(r.currency), attempts: Number(r.attempts), lastError: r.last_error ? String(r.last_error) : null,
      createdAt: new Date(String(r.created_at)), sentAt: r.sent_at ? new Date(String(r.sent_at)) : null, destinationHint: r.destination_hint ? String(r.destination_hint) : null,
    })),
  };
}
