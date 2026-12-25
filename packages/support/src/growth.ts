/**
 * GrowthService: invite codes, friend rewards, partners (introducing brokers) and the growth engine.
 *
 * Rules (roadmap Phase 9 gate: "self-referral caught"):
 *  - A friend reward (20 USD) needs the invited person to be fully verified and to have deposited 100 USD.
 *    It is then HELD 30 days and paid only if no self-referral signal appeared meanwhile.
 *  - Same device / same payment / same identity → blocked automatically. Same network only (shared Wi-Fi and
 *    mobile networks are common) or too many rewards in 30 days → a person in compliance decides.
 *  - Customers never learn WHICH signal matched (that would teach how to get around it).
 *  - Partners are approved by staff; they earn a rate per lot on their clients' real-account trades, held 30 days.
 *    The partner area never shows client names, emails, phone numbers or user ids.
 *  - Money moves only through the ledger (LedgerRepo), in one statement per payment.
 */
import { randomBytes } from 'node:crypto';
import type { LedgerRepo } from '@helogen/money';
import { GrowthRepo, type ReferralRow, type PartnerRow, type Signal } from './growth-repo.ts';
import { cleanMessage, cleanWebsite, newInviteCode } from './text.ts';

export const GROWTH_RULES = {
  rewardMinor: 2_000n,           // 20.00 USD
  rewardCurrency: 'USD',
  qualifyDepositMinor: 10_000n,  // 100.00 USD deposited by the friend
  holdDays: 30,
  maxRewardsPer30d: 20,          // more than this in 30 days → staff review
  commissionHoldDays: 30,
  maxRateMinorPerLot: 2_000n,    // 20 USD per lot
} as const;

export type GrowthError = 'invalid' | 'verify' | 'exists' | 'not_found' | 'denied';

export interface GrowthConfig {
  repo: GrowthRepo;
  ledger: LedgerRepo;
  /** Verification level of the invited person (full = may withdraw). */
  compliance?: { allowance(userId: string): Promise<{ withdraw: 'ok' | 'verify' | 'review' }> };
  audit?: (staffId: string, action: string, target: string, details?: Record<string, unknown>) => Promise<unknown>;
  paused?: () => boolean | Promise<boolean>;
}

export interface FriendView { n: number; joinedAt: Date; status: 'waiting' | 'held' | 'paid' | 'not_eligible' | 'checking'; rewardMinor: bigint | null; currency: string | null; releaseAt: Date | null }
export interface ClientView { client: string; joinedAt: Date; country: string; status: 'active' | 'not_eligible' | 'checking'; lots30d: string; commissionMinor: bigint }

/** "C-1A2B3C4D": a stable client number for one partner; it cannot be turned back into the customer. */
export const clientNumber = (key: string) => `C-${key.slice(0, 8).toUpperCase()}`;
const lots = (centilots: number) => (centilots / 100).toFixed(2);

export class GrowthService {
  constructor(private readonly cfg: GrowthConfig) {}

  /* ================= customers ================= */
  /** The customer's own invite code (made the first time it is asked for). */
  async inviteCode(userId: string): Promise<string> {
    const have = await this.cfg.repo.codeOf(userId);
    if (have) return have;
    for (let i = 0; i < 10; i++) {
      const r = await this.cfg.repo.claimCode(userId, newInviteCode(randomBytes));
      if (r !== 'taken') return r;
    }
    throw new Error('could not make an invite code');
  }

  /** Invited friends, numbered, with no names or emails; a blocked one shows only "not eligible". */
  async myInvites(userId: string): Promise<{ friends: FriendView[]; heldMinor: bigint; paidMinor: bigint }> {
    const rows = await this.cfg.repo.referralsOf(userId);
    const friends = rows.map((r, i): FriendView => ({
      n: rows.length - i, joinedAt: r.createdAt,
      status: r.status === 'blocked' || r.status === 'cancelled' ? 'not_eligible' : r.status === 'review' ? 'checking' : (r.status as FriendView['status']),
      rewardMinor: r.status === 'held' || r.status === 'paid' ? r.rewardMinor : null, currency: r.currency, releaseAt: r.status === 'held' ? r.releaseAt : null,
    }));
    return { friends, ...(await this.cfg.repo.rewardTotals(userId)) };
  }

  async partnerStatus(userId: string): Promise<PartnerRow | null> { return this.cfg.repo.partner(userId); }

  async applyPartner(a: { userId: string; emailVerified: boolean }, input: { website?: unknown; plan?: unknown }): Promise<{ ok: true } | { ok: false; error: GrowthError }> {
    if (!a.emailVerified) return { ok: false, error: 'verify' };
    if (this.cfg.compliance && (await this.cfg.compliance.allowance(a.userId)).withdraw !== 'ok') return { ok: false, error: 'verify' };
    const website = cleanWebsite(input.website);
    const plan = cleanMessage(input.plan, 600);
    if (!website || !plan || [...plan].length < 10) return { ok: false, error: 'invalid' };
    return (await this.cfg.repo.apply(a.userId, website, plan)) ? { ok: true } : { ok: false, error: 'exists' };
  }

  /* ================= partner area (scoped to the partner) ================= */
  /** Throws unless `userId` is an ACTIVE partner — every partner page calls it before reading anything. */
  async requirePartner(userId: string): Promise<PartnerRow> {
    const p = await this.cfg.repo.partner(userId);
    if (!p || p.status !== 'active') throw new Error('not a partner');
    return p;
  }
  async partnerSummary(userId: string) {
    const p = await this.requirePartner(userId);
    const s = await this.cfg.repo.partnerSummary(userId);
    return { ...s, lots30d: lots(s.centilots30d), rateMinorPerLot: p.rateMinorPerLot ?? 0n, code: await this.inviteCode(userId) };
  }
  async partnerClients(userId: string): Promise<ClientView[]> {
    await this.requirePartner(userId);
    return (await this.cfg.repo.partnerClients(userId)).map((c) => ({
      client: clientNumber(c.key), joinedAt: c.joinedAt, country: c.country, lots30d: lots(c.centilots30d), commissionMinor: c.commissionMinor,
      status: c.status === 'active' ? 'active' : c.status === 'review' ? 'checking' : 'not_eligible',
    }));
  }
  async partnerCommissions(userId: string) {
    await this.requirePartner(userId);
    return (await this.cfg.repo.partnerCommissions(userId)).map((c) => ({ ...c, client: clientNumber(c.key), lots: lots(c.centilots) }));
  }

  /* ================= engine ================= */
  /**
   * One pass: link new sign-ups → look for self-referral signals → block → qualify friends → pay rewards that
   * finished their 30 days → add partner commission → pay released commission. Safe to run in several
   * processes at once (every state change is conditional, every payment one locked statement).
   */
  async runEngine(): Promise<{ linked: number; signals: number; blocked: number; qualified: number; paid: number; accrued: number; cpa: number; partnersPaid: number; paused: boolean }> {
    const out = { linked: 0, signals: 0, blocked: 0, qualified: 0, paid: 0, accrued: 0, cpa: 0, partnersPaid: 0, paused: false };
    if (await this.cfg.paused?.()) return { ...out, paused: true };
    const r = this.cfg.repo;
    out.linked = await r.attribute();
    out.signals = await r.findSignals();
    out.blocked = (await r.blockSelfReferrals()).length;
    for (const f of await r.depositedEnough(GROWTH_RULES.rewardCurrency, GROWTH_RULES.qualifyDepositMinor)) {
      if (this.cfg.compliance && (await this.cfg.compliance.allowance(f.referredId)).withdraw !== 'ok') continue;
      if (await r.qualify(f.id, { rewardMinor: GROWTH_RULES.rewardMinor, currency: GROWTH_RULES.rewardCurrency, holdDays: GROWTH_RULES.holdDays, maxPer30d: GROWTH_RULES.maxRewardsPer30d })) out.qualified++;
    }
    for (const due of await r.dueRewards()) {
      await this.cfg.ledger.ensureWallet(due.referrerId, due.currency);
      await this.cfg.ledger.ensurePromo(due.currency);
      if (await this.cfg.ledger.payReferralReward(due.id)) out.paid++;
    }
    out.accrued = await r.accrueCommission(GROWTH_RULES.commissionHoldDays);
    // CPA (Step 19): once per client, only when the client is fully verified.
    for (const c of await r.cpaCandidates()) {
      if (this.cfg.compliance && (await this.cfg.compliance.allowance(c.clientId)).withdraw !== 'ok') continue;
      if (await r.addCpa(c, GROWTH_RULES.commissionHoldDays)) out.cpa++;
    }
    for (const partnerId of await r.partnersDue()) {
      await this.cfg.ledger.ensureWallet(partnerId, 'USD');
      await this.cfg.ledger.ensurePromo('USD');
      if (await this.cfg.ledger.payPartnerCommission(partnerId)) out.partnersPaid++;
    }
    return out;
  }

  /* ================= staff (compliance) ================= */
  reviewQueue(): Promise<ReferralRow[]> { return this.cfg.repo.reviewQueue(); }
  partners(status?: PartnerRow['status']) { return this.cfg.repo.partners(status); }

  async decide(staff: { id: string }, referralId: unknown, approve: boolean): Promise<boolean> {
    if (typeof referralId !== 'string') return false;
    const before = await this.cfg.repo.referral(referralId);
    if (!before || before.status !== 'review') return false;
    // A strong signal found after it went to review still blocks it: staff cannot approve a same-device pair.
    if (approve && before.signals.some((s: Signal) => s !== 'same_network')) return false;
    const ok = await this.cfg.repo.decide(referralId, staff.id, approve);
    if (ok) await this.cfg.audit?.(staff.id, approve ? 'referral.approved' : 'referral.blocked', referralId, { reason: before.reason, signals: before.signals });
    return ok;
  }

  /** Step 18: staff set or clear a partner's upline (partners.manage). Audited. */
  async setUpline(staff: { id: string }, userId: unknown, parentId: unknown): Promise<true | string> {
    if (typeof userId !== 'string' || (parentId !== null && typeof parentId !== 'string')) return 'Choose a partner.';
    const parent = parentId === '' ? null : (parentId as string | null);
    const r = await this.cfg.repo.setParent(userId, parent, staff.id);
    if (r === true) await this.cfg.audit?.(staff.id, 'partner.upline', userId, { parentId: parent });
    return r;
  }
  levelSplits() { return this.cfg.repo.levelSplits(); }
  plans() { return this.cfg.repo.plans(); }
  /** Step 19: staff choose a partner's plan (partners.manage). Counts for new deals only. Audited. */
  async setPlan(staff: { id: string }, userId: unknown, planCode: unknown): Promise<true | string> {
    if (typeof userId !== 'string' || typeof planCode !== 'string') return 'Choose a plan.';
    const code = planCode === '' ? null : planCode;
    const r = await this.cfg.repo.setPlan(userId, code, staff.id);
    if (r === true) await this.cfg.audit?.(staff.id, 'partner.plan', userId, { plan: code });
    return r;
  }

  async decidePartner(staff: { id: string }, userId: unknown, decision: 'approve' | 'reject' | 'suspend' | 'resume', rateUsd?: unknown, reason?: unknown): Promise<boolean> {
    if (typeof userId !== 'string') return false;
    let rate: bigint | null = null;
    if (decision === 'approve') {
      if (typeof rateUsd !== 'string' || !/^\d{1,2}(\.\d{1,2})?$/.test(rateUsd.trim())) return false;
      const [w, f = ''] = rateUsd.trim().split('.');
      rate = BigInt(w!) * 100n + BigInt((f + '00').slice(0, 2));
      if (rate > GROWTH_RULES.maxRateMinorPerLot) return false;
    }
    const why = reason === undefined || reason === '' ? null : cleanMessage(reason, 300);
    if ((decision === 'reject' || decision === 'suspend') && !why) return false;
    const to = decision === 'approve' || decision === 'resume' ? 'active' : decision === 'reject' ? 'rejected' : 'suspended';
    const ok = await this.cfg.repo.decidePartner(userId, staff.id, to, rate, why);
    if (ok) await this.cfg.audit?.(staff.id, `partner.${decision}`, userId, { rateMinorPerLot: rate?.toString() ?? null });
    return ok;
  }
}
