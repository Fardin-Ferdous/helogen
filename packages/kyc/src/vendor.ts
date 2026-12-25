/**
 * Identity-verification vendor (checks documents, liveness, etc.). We send a submission, the vendor
 * decides, then tells us through a signed webhook; we never trust the webhook body for the decision,
 * we read the decision back from the vendor itself.
 *
 * DemoKycVendor stands in for a real vendor in development: a test page lets you press Approve or Reject.
 * It is never available in production (the app refuses to start with its secret set).
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export type VendorDecision = { status: 'pending' } | { status: 'approved' } | { status: 'rejected'; reason: string };
export interface KycWebhookEvent { eventId: string; type: 'check.completed'; ref: string }
export interface KycVendor {
  readonly id: string;
  createCheck(p: { submissionId: string; kind: string; docType: string; files: number }): Promise<{ ref: string; reviewUrl?: string }>;
  getDecision(ref: string): Promise<VendorDecision | null>;
  verifyWebhook(rawBody: string, h: { signature: string | null; timestamp: string | null }, nowMs: number): KycWebhookEvent | null;
}

export const KYC_WEBHOOK_WINDOW_MS = 5 * 60_000;

export function signKycWebhook(secret: string, timestamp: string, rawBody: string): string {
  return createHmac('sha256', secret).update(`kyc.${timestamp}.${rawBody}`).digest('hex');
}

export function verifyKycWebhook(secret: string, rawBody: string, h: { signature: string | null; timestamp: string | null }, nowMs: number): KycWebhookEvent | null {
  if (!h.signature || !h.timestamp || !/^\d{10}$/.test(h.timestamp) || !/^[0-9a-f]{64}$/.test(h.signature) || rawBody.length > 4096) return null;
  if (Math.abs(nowMs - Number(h.timestamp) * 1000) > KYC_WEBHOOK_WINDOW_MS) return null;
  const want = Buffer.from(signKycWebhook(secret, h.timestamp, rawBody), 'hex');
  const got = Buffer.from(h.signature, 'hex');
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  let b: Partial<KycWebhookEvent>;
  try { b = JSON.parse(rawBody) as Partial<KycWebhookEvent>; } catch { return null; }
  if (typeof b.eventId !== 'string' || !/^[A-Za-z0-9_-]{8,100}$/.test(b.eventId) || b.type !== 'check.completed' || typeof b.ref !== 'string' || !/^[A-Za-z0-9_-]{4,100}$/.test(b.ref)) return null;
  return { eventId: b.eventId, type: b.type, ref: b.ref };
}

/**
 * Manual review: no outside vendor. The submission waits in the Admin CMS ("Verifications") until a compliance
 * officer compares the NID photos with the profile and approves or rejects it. No webhook, no external call.
 */
export class ManualKycVendor implements KycVendor {
  readonly id = 'manual';
  async createCheck(p: { submissionId: string }) { return { ref: `manual-${p.submissionId}` }; }
  async getDecision(): Promise<VendorDecision | null> { return null; }
  verifyWebhook(): KycWebhookEvent | null { return null; }
}

export class DemoKycVendor implements KycVendor {
  readonly id = 'demo';
  private checks = new Map<string, { submissionId: string; kind: string; docType: string; decision: VendorDecision }>();
  constructor(private readonly secret: string, private readonly reviewBase = '/kyc-review/demo') {
    if (secret.length < 32) throw new Error('demo KYC secret must be at least 32 characters');
  }
  async createCheck(p: { submissionId: string; kind: string; docType: string }) {
    const ref = `kc_${randomBytes(12).toString('hex')}`;
    this.checks.set(ref, { submissionId: p.submissionId, kind: p.kind, docType: p.docType, decision: { status: 'pending' } });
    return { ref, reviewUrl: `${this.reviewBase}/${ref}` };
  }
  async getDecision(ref: string) { return this.checks.get(ref)?.decision ?? null; }
  info(ref: string) { const c = this.checks.get(ref); return c ? { ...c } : null; }
  verifyWebhook(rawBody: string, h: { signature: string | null; timestamp: string | null }, nowMs: number) { return verifyKycWebhook(this.secret, rawBody, h, nowMs); }

  /** Test page action: record the decision and return the signed webhook the vendor would send. */
  decide(ref: string, decision: { approve: true } | { approve: false; reason: string }, nowMs = Date.now()) {
    const c = this.checks.get(ref);
    if (!c || c.decision.status !== 'pending') return null;
    c.decision = decision.approve ? { status: 'approved' } : { status: 'rejected', reason: decision.reason.slice(0, 300) };
    const body = JSON.stringify({ eventId: `ev_${randomBytes(10).toString('hex')}`, type: 'check.completed', ref });
    const ts = String(Math.floor(nowMs / 1000));
    return { body, headers: { 'x-kyc-signature': signKycWebhook(this.secret, ts, body), 'x-kyc-timestamp': ts } };
  }
}
