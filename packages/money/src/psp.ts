/**
 * Payment providers (PSPs). Every provider implements the same small interface, so real ones
 * (cards, banks, crypto) plug in during Phase 12 without changing the money rules.
 *
 * Webhooks are never trusted on their own (roadmap Phase 4):
 *  1. HMAC-SHA256 signature over "timestamp.body" with the provider secret, compared in constant time
 *  2. timestamp within 5 minutes (old captured webhooks cannot be replayed later)
 *  3. each event id handled once (replay store in the database)
 *  4. the amount, currency and status are then read again from the provider's API, and the
 *     webhook body itself is only used as a hint
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export type MethodKind = 'card' | 'bank' | 'crypto' | 'ewallet';
export interface PaymentMethod {
  id: string; provider: string; kind: MethodKind; name: string; currencies: readonly string[];
  minMinor: bigint; maxMinor: bigint; processingTime: string;
  /** Card-like methods: withdrawals to this route are capped at what was deposited through it. */
  capToDeposits: boolean;
  /** Crypto methods: the coin and the network it travels on (shown with their logos). */
  asset?: string; network?: string;
  /** Deposit only (e.g. MetaMask): never offered as a withdrawal route. */
  depositOnly?: boolean;
}
/** `payerFingerprint`: the provider's own stable id for the card / bank account / wallet that paid (never the number itself). */
export interface ProviderPayment { ref: string; status: 'pending' | 'succeeded' | 'failed'; amountMinor: bigint; currency: string; route: string | null; payerFingerprint?: string | null }
export interface ProviderPayout { ref: string; status: 'pending' | 'completed' | 'failed'; amountMinor: bigint; currency: string }
export interface WebhookEvent { eventId: string; type: 'payment.succeeded' | 'payment.failed' | 'payout.completed' | 'payout.failed'; ref: string }

export interface PaymentProvider {
  readonly id: string;
  readonly methods: readonly PaymentMethod[];
  createCheckout(p: { depositId: string; amountMinor: bigint; currency: string; method: string }): Promise<{ providerRef: string; redirectUrl: string }>;
  getPayment(ref: string): Promise<ProviderPayment | null>;
  createPayout(p: { withdrawalId: string; amountMinor: bigint; currency: string; route: string }): Promise<{ providerRef: string }>;
  getPayout(ref: string): Promise<ProviderPayout | null>;
  /** Optional: may this payment still be cancelled by the customer? (Crypto: not once a transfer was seen.) */
  cancelPayment?(ref: string): Promise<boolean>;
  /** Returns the event if signature and timestamp are valid; null otherwise. */
  verifyWebhook(rawBody: string, headers: { signature: string | null; timestamp: string | null }, nowMs: number): WebhookEvent | null;
}

export const WEBHOOK_WINDOW_MS = 5 * 60_000;

export function signWebhook(secret: string, timestamp: string, rawBody: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
}

export function verifySignedWebhook(secret: string, rawBody: string, h: { signature: string | null; timestamp: string | null }, nowMs: number): WebhookEvent | null {
  if (!h.signature || !h.timestamp || !/^\d{10,13}$/.test(h.timestamp) || !/^[0-9a-f]{64}$/.test(h.signature) || rawBody.length > 16_384) return null;
  const ts = Number(h.timestamp) * (h.timestamp.length === 10 ? 1000 : 1);
  if (Math.abs(nowMs - ts) > WEBHOOK_WINDOW_MS) return null;
  const expected = Buffer.from(signWebhook(secret, h.timestamp, rawBody), 'hex');
  const given = Buffer.from(h.signature, 'hex');
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  let body: unknown;
  try { body = JSON.parse(rawBody); } catch { return null; }
  const b = body as Partial<WebhookEvent>;
  const types = ['payment.succeeded', 'payment.failed', 'payout.completed', 'payout.failed'];
  if (typeof b.eventId !== 'string' || !/^[A-Za-z0-9_-]{8,100}$/.test(b.eventId) || typeof b.ref !== 'string' || b.ref.length > 100 || !types.includes(String(b.type))) return null;
  return { eventId: b.eventId, type: b.type as WebhookEvent['type'], ref: b.ref };
}

/* ------------------------------------------------------------------ */
/* Test provider: no real money. Disabled in production (see app).     */
/* ------------------------------------------------------------------ */
const usd = (dollars: number) => BigInt(dollars) * 100n;

export class DemoPsp implements PaymentProvider {
  readonly id = 'demo';
  readonly methods: readonly PaymentMethod[] = [
    { id: 'demo_card', provider: 'demo', kind: 'card', name: 'Test card', currencies: ['USD', 'EUR', 'GBP'], minMinor: usd(10), maxMinor: usd(10_000), processingTime: 'Instant', capToDeposits: true },
    { id: 'demo_bank', provider: 'demo', kind: 'bank', name: 'Test bank transfer', currencies: ['USD', 'EUR', 'GBP', 'AED', 'INR'], minMinor: usd(10), maxMinor: usd(50_000), processingTime: 'Instant (test)', capToDeposits: false },
    { id: 'demo_crypto', provider: 'demo', kind: 'crypto', name: 'Test USDT (TRC20)', currencies: ['USD'], minMinor: usd(10), maxMinor: usd(100_000), processingTime: 'Instant (test)', capToDeposits: false, asset: 'USDT', network: 'TRC20' },
  ];
  private payments = new Map<string, ProviderPayment & { depositId: string; method: string }>();
  /** Test numbers used when the payer types none (every such test payment then looks like the same card / bank / wallet). */
  static readonly DEFAULT_PAYER: Record<string, string> = { demo_card: '4242424242424242', demo_bank: '1000000001', demo_crypto: '7700000099' };
  private payouts = new Map<string, ProviderPayout & { withdrawalId: string }>();

  constructor(private readonly secret: string, private readonly checkoutBase = '/pay/demo') {
    if (secret.length < 32) throw new Error('demo PSP secret must be at least 32 characters');
  }

  async createCheckout(p: { depositId: string; amountMinor: bigint; currency: string; method: string }) {
    const ref = `dp_${randomBytes(12).toString('hex')}`;
    this.payments.set(ref, { ref, depositId: p.depositId, method: p.method, status: 'pending', amountMinor: p.amountMinor, currency: p.currency, route: null });
    return { providerRef: ref, redirectUrl: `${this.checkoutBase}/${ref}` };
  }
  async getPayment(ref: string) { const x = this.payments.get(ref); return x ? { ref: x.ref, status: x.status, amountMinor: x.amountMinor, currency: x.currency, route: x.route, payerFingerprint: x.payerFingerprint ?? null } : null; }
  checkoutInfo(ref: string) { const x = this.payments.get(ref); return x ? { ...x } : null; }

  async createPayout(p: { withdrawalId: string; amountMinor: bigint; currency: string; route: string }) {
    const ref = `po_${randomBytes(12).toString('hex')}`;
    this.payouts.set(ref, { ref, withdrawalId: p.withdrawalId, status: 'pending', amountMinor: p.amountMinor, currency: p.currency });
    return { providerRef: ref };
  }
  async getPayout(ref: string) { const x = this.payouts.get(ref); return x ? { ref: x.ref, status: x.status, amountMinor: x.amountMinor, currency: x.currency } : null; }

  verifyWebhook(rawBody: string, headers: { signature: string | null; timestamp: string | null }, nowMs: number) {
    return verifySignedWebhook(this.secret, rawBody, headers, nowMs);
  }

  /** What the provider's side does when the customer pays (or fails) on its page: update its record and build the signed webhook. */
  /**
   * `payer`: the test card / bank account / wallet number typed on the test page (digits only, 8–19). Like a real
   * provider, it becomes a fingerprint (keyed hash) and a masked route; the number itself is not kept.
   */
  finishPayment(ref: string, success: boolean, nowMs = Date.now(), payer?: string | null) {
    const x = this.payments.get(ref);
    if (!x || x.status !== 'pending') return null;
    const digits = payer && /^\d{8,19}$/.test(payer) ? payer : (DemoPsp.DEFAULT_PAYER[x.method] ?? '4242424242424242');
    x.status = success ? 'succeeded' : 'failed';
    if (success) {
      const last4 = digits.slice(-4);
      x.route = x.method === 'demo_card' ? `Test card •••• ${last4}` : x.method === 'demo_bank' ? `Test bank •••• ${last4}` : `Test wallet …${last4}`;
      x.payerFingerprint = createHmac('sha256', this.secret).update(`payer:${x.method}:${digits}`).digest('hex');
    }
    return this.webhook({ eventId: `ev_${randomBytes(12).toString('hex')}`, type: success ? 'payment.succeeded' : 'payment.failed', ref }, nowMs);
  }
  finishPayout(ref: string, success: boolean, nowMs = Date.now()) {
    const x = this.payouts.get(ref);
    if (!x || x.status !== 'pending') return null;
    x.status = success ? 'completed' : 'failed';
    return this.webhook({ eventId: `ev_${randomBytes(12).toString('hex')}`, type: success ? 'payout.completed' : 'payout.failed', ref }, nowMs);
  }
  webhook(event: WebhookEvent, nowMs = Date.now()) {
    const body = JSON.stringify(event);
    const timestamp = String(Math.floor(nowMs / 1000));
    return { body, headers: { 'x-demo-signature': signWebhook(this.secret, timestamp, body), 'x-demo-timestamp': timestamp } };
  }
}
