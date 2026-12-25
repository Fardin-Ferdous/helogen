/**
 * Referral and partner storage (PostgreSQL). Money never moves here: rewards and commission are paid by
 * LedgerRepo.payReferralReward / payPartnerCommission (packages/money), the only code that writes the ledger.
 *
 * Partner queries take the partner's own id and return NO client names, emails, phone numbers or user ids.
 */
import type { Query } from '@helogen/identity';
import { isUuid } from './repo.ts';

export type ReferralStatus = 'waiting' | 'held' | 'paid' | 'blocked' | 'review' | 'cancelled' | 'active';
export type Signal = 'same_device' | 'same_payment' | 'same_identity' | 'same_network';
export const BLOCKING_SIGNALS: readonly Signal[] = ['same_device', 'same_payment', 'same_identity'];
export interface ReferralRow {
  id: string; referredId: string; referrerId: string; kind: 'friend' | 'partner'; status: ReferralStatus; reason: string | null;
  rewardMinor: bigint | null; currency: string | null; qualifiedAt: Date | null; releaseAt: Date | null; paidAt: Date | null; createdAt: Date; signals: Signal[];
}
export interface PartnerRow { userId: string; status: 'applied' | 'active' | 'rejected' | 'suspended'; website: string; plan: string; rateMinorPerLot: bigint | null; appliedAt: Date; decidedAt: Date | null; reason: string | null; parentId: string | null; planCode: string | null }
export interface PartnerPlan { code: string; name: string; kind: 'per_lot' | 'revenue_share' | 'spread_share'; baseRate: number; rates: { symbol: string; type: string; rate: number }[]; cpaMinor: bigint; cpaMinDepositMinor: bigint; partners: number; updatedAt: Date }

const d = (v: unknown) => (v instanceof Date ? v : new Date(String(v)));
const dn = (v: unknown) => (v === null || v === undefined ? null : d(v));
const bn = (v: unknown) => (v === null || v === undefined ? null : BigInt(String(v)));
const arr = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' && v.startsWith('{') ? v.slice(1, -1).split(',').filter(Boolean) : []);

const R_COLS = `rf.id, rf.referred_id, rf.referrer_id, rf.kind, rf.status, rf.reason, rf.reward_minor, rf.currency, rf.qualified_at, rf.release_at, rf.paid_at, rf.created_at,
  coalesce((SELECT array_agg(s.signal ORDER BY s.signal) FROM referral_signals s WHERE s.referral_id = rf.id), '{}') AS signals`;
const toReferral = (r: Record<string, unknown>): ReferralRow => ({
  id: String(r.id), referredId: String(r.referred_id), referrerId: String(r.referrer_id), kind: r.kind as ReferralRow['kind'], status: r.status as ReferralStatus,
  reason: (r.reason as string) ?? null, rewardMinor: bn(r.reward_minor), currency: (r.currency as string) ?? null, qualifiedAt: dn(r.qualified_at),
  releaseAt: dn(r.release_at), paidAt: dn(r.paid_at), createdAt: d(r.created_at), signals: arr(r.signals) as Signal[],
});
const toPartner = (r: Record<string, unknown>): PartnerRow => ({
  userId: String(r.user_id), status: r.status as PartnerRow['status'], website: String(r.website), plan: String(r.plan), rateMinorPerLot: bn(r.rate_minor_per_lot),
  appliedAt: d(r.applied_at), decidedAt: dn(r.decided_at), reason: (r.reason as string) ?? null,
  parentId: r.parent_id ? String(r.parent_id) : null, planCode: r.plan_code ? String(r.plan_code) : null,
});

export class GrowthRepo {
  constructor(private readonly q: Query) {}

  /* ---------------- invite codes ---------------- */
  async codeOf(userId: string): Promise<string | null> {
    const r = (await this.q(`SELECT code FROM referral_codes WHERE user_id = $1`, [userId]))[0];
    return r ? String(r.code) : null;
  }
  /** Gives the customer `code` unless they already have one; 'taken' = that code belongs to someone else (try another). */
  async claimCode(userId: string, code: string): Promise<string | 'taken'> {
    try {
      await this.q(`INSERT INTO referral_codes (code, user_id) VALUES ($1, $2) ON CONFLICT (user_id) DO NOTHING RETURNING code`, [code, userId]);
    } catch (e) {
      if (/referral_codes_pkey|duplicate key/.test(String((e as Error).message))) return 'taken';
      throw e;
    }
    return (await this.codeOf(userId)) ?? 'taken';
  }

  /* ---------------- engine steps ---------------- */
  /**
   * Links customers who signed up with an invite code to its owner (once, never changed). A code links only
   * sign-ups made after it existed; a closed or locked inviter gets nobody. Active partner → partner client.
   */
  async attribute(): Promise<number> {
    return (await this.q(
      `INSERT INTO referrals (referred_id, referrer_id, kind, status)
       SELECT u.id, c.user_id, CASE WHEN pa.status = 'active' THEN 'partner' ELSE 'friend' END, CASE WHEN pa.status = 'active' THEN 'active' ELSE 'waiting' END
       FROM users u JOIN referral_codes c ON c.code = u.partner_code
       JOIN users iu ON iu.id = c.user_id AND iu.status = 'active'
       LEFT JOIN partners pa ON pa.user_id = c.user_id
       WHERE u.partner_code IS NOT NULL AND u.id <> c.user_id AND u.created_at >= c.created_at
         AND NOT EXISTS (SELECT 1 FROM referrals x WHERE x.referred_id = u.id)
       ORDER BY u.created_at LIMIT 1000
       ON CONFLICT (referred_id) DO NOTHING RETURNING id`, [])).length;
  }

  /**
   * Looks for signs that inviter and invited are the same person, for every referral still open, and records
   * which signal matched (never the device id, card or address itself):
   *  same_device   — both signed in on the same browser/device (device cookie hash)
   *  same_payment  — both paid with the same card / bank account / wallet (provider fingerprint hash)
   *  same_identity — same verified phone number, or the same identity document file
   *  same_network  — both signed in from the same IP address in the last 90 days (weak: shared networks exist)
   */
  async findSignals(): Promise<number> {
    return (await this.q(
      `WITH o1 AS (SELECT id, referrer_id AS a, referred_id AS b FROM referrals WHERE status IN ('waiting', 'held', 'review', 'active')),
       sig AS (
         SELECT o1.id, 'same_device' AS s FROM o1 WHERE EXISTS (
           SELECT 1 FROM known_devices x JOIN known_devices y ON y.device_hash = x.device_hash WHERE x.user_id = o1.a AND y.user_id = o1.b)
         UNION ALL
         SELECT o1.id, 'same_payment' FROM o1 WHERE EXISTS (
           SELECT 1 FROM deposits x JOIN deposits y ON y.payer_hash = x.payer_hash
           WHERE x.user_id = o1.a AND y.user_id = o1.b AND x.status = 'confirmed' AND y.status = 'confirmed')
         UNION ALL
         SELECT o1.id, 'same_identity' FROM o1 WHERE EXISTS (
           SELECT 1 FROM kyc_profiles x JOIN kyc_profiles y ON y.phone_hash = x.phone_hash
           WHERE x.user_id = o1.a AND y.user_id = o1.b AND x.phone_verified_at IS NOT NULL AND y.phone_verified_at IS NOT NULL)
           OR EXISTS (SELECT 1 FROM kyc_documents x JOIN kyc_documents y ON y.sha256 = x.sha256 WHERE x.user_id = o1.a AND y.user_id = o1.b)
         UNION ALL
         SELECT o1.id, 'same_network' FROM o1 WHERE EXISTS (
           SELECT 1 FROM login_events x JOIN login_events y ON y.ip = x.ip
           WHERE x.user_id = o1.a AND y.user_id = o1.b AND x.ip IS NOT NULL AND x.result = 'success' AND y.result = 'success'
             AND x.at > now() - interval '90 days' AND y.at > now() - interval '90 days'))
       INSERT INTO referral_signals (referral_id, signal) SELECT id, s FROM sig ON CONFLICT DO NOTHING RETURNING referral_id`, [])).length;
  }

  /** Blocks open referrals with a strong self-referral signal (and holds no partner commission for them any more). */
  async blockSelfReferrals(): Promise<{ id: string; kind: string; referrerId: string; referredId: string; reason: string }[]> {
    const rows = await this.q(
      `WITH bad AS (
         SELECT rf.id, (SELECT s.signal FROM referral_signals s WHERE s.referral_id = rf.id AND s.signal IN ('same_device', 'same_payment', 'same_identity')
                        ORDER BY array_position(ARRAY['same_device', 'same_payment', 'same_identity'], s.signal) LIMIT 1) AS why
         FROM referrals rf WHERE rf.status IN ('waiting', 'held', 'active')),
       up AS (
         UPDATE referrals rf SET status = 'blocked', reason = bad.why, updated_at = now()
         FROM bad WHERE bad.id = rf.id AND bad.why IS NOT NULL RETURNING rf.id, rf.kind, rf.referrer_id, rf.referred_id, rf.reason),
       pc AS (
         UPDATE partner_commissions c SET status = 'blocked' FROM up
         WHERE up.kind = 'partner' AND c.client_id = up.referred_id AND (c.partner_id = up.referrer_id OR c.source_partner_id = up.referrer_id)
           AND c.status = 'held' RETURNING c.deal_id),
       cpa AS (
         UPDATE partner_cpa x SET status = 'blocked' FROM up
         WHERE up.kind = 'partner' AND x.client_id = up.referred_id AND x.partner_id = up.referrer_id AND x.status = 'held' RETURNING x.client_id)
       SELECT up.*, (SELECT count(*) FROM pc) + (SELECT count(*) FROM cpa) AS blocked_commission FROM up`, []);
    return rows.map((r) => ({ id: String(r.id), kind: String(r.kind), referrerId: String(r.referrer_id), referredId: String(r.referred_id), reason: String(r.reason) }));
  }

  /** Friends still waiting who have now deposited enough (confirmed, in `currency`). KYC is checked by the service. */
  async depositedEnough(currency: string, minMinor: bigint): Promise<ReferralRow[]> {
    return (await this.q(
      `SELECT ${R_COLS} FROM referrals rf
       WHERE rf.kind = 'friend' AND rf.status = 'waiting'
         AND (SELECT coalesce(sum(dp.amount_minor), 0) FROM deposits dp WHERE dp.user_id = rf.referred_id AND dp.status = 'confirmed' AND dp.currency = $1) >= $2::bigint
       ORDER BY rf.created_at LIMIT 500`, [currency, minMinor.toString()])).map(toReferral);
  }

  /**
   * The friend qualified: fix the reward and the release date (30 days on). Goes to staff review instead when the
   * two only share a network, or the inviter already earned `maxPer30d` rewards in the last 30 days.
   */
  async qualify(id: string, p: { rewardMinor: bigint; currency: string; holdDays: number; maxPer30d: number }): Promise<ReferralStatus | null> {
    const r = (await this.q(
      `WITH me AS (SELECT referrer_id FROM referrals WHERE id = $1),
       lim AS (SELECT count(*) AS n FROM referrals x, me WHERE x.referrer_id = me.referrer_id AND x.id <> $1 AND x.status IN ('held', 'paid') AND x.qualified_at > now() - interval '30 days'),
       net AS (SELECT EXISTS (SELECT 1 FROM referral_signals s WHERE s.referral_id = $1 AND s.signal = 'same_network') AS shared)
       UPDATE referrals SET
         status = CASE WHEN (SELECT shared FROM net) OR (SELECT n FROM lim) >= $5 THEN 'review' ELSE 'held' END,
         reason = CASE WHEN (SELECT shared FROM net) THEN 'same_network' WHEN (SELECT n FROM lim) >= $5 THEN 'limit' ELSE NULL END,
         reward_minor = $2::bigint, currency = $3, qualified_at = now(), release_at = now() + make_interval(days => $4), updated_at = now()
       WHERE id = $1 AND status = 'waiting' AND kind = 'friend' RETURNING status`,
      [id, p.rewardMinor.toString(), p.currency, p.holdDays, p.maxPer30d]))[0];
    return r ? (r.status as ReferralStatus) : null;
  }

  /** Held friend rewards whose 30 days are over (the ledger statement checks everything again). */
  async dueRewards(): Promise<{ id: string; referrerId: string; currency: string }[]> {
    return (await this.q(
      `SELECT id, referrer_id, currency FROM referrals WHERE status = 'held' AND kind = 'friend' AND release_at <= now() ORDER BY release_at LIMIT 500`, []))
      .map((r) => ({ id: String(r.id), referrerId: String(r.referrer_id), currency: String(r.currency) }));
  }

  /**
   * Commission for partner clients' closed deals on REAL accounts: rate × lots, held 30 days. Each deal once.
   * Not counted: deals opened before the client signed up, and trades held under a minute (churning).
   */
  /**
   * Level-0 commission for new client deals, and in the same statement the upline commission (Step 18): for each
   * level with a share, the partner that many levels up (active, not the client) gets share x the level-0 amount.
   * Returns the number of level-0 rows.
   */
  async accrueCommission(holdDays: number): Promise<number> {
    const rows = await this.q(
      `WITH RECURSIVE base AS (
         INSERT INTO partner_commissions (deal_id, partner_id, client_id, volume_centilots, amount_minor, release_at)
         SELECT td.id, rf.referrer_id, rf.referred_id, td.volume_centilots, partner_deal_amount(rf.referrer_id, td.id), now() + make_interval(days => $1)
         FROM trade_deals td
         JOIN trading_accounts ta ON ta.id = td.trading_account_id AND ta.kind = 'real'
         JOIN referrals rf ON rf.referred_id = ta.user_id AND rf.kind = 'partner' AND rf.status = 'active'
         JOIN partners pa ON pa.user_id = rf.referrer_id AND pa.status = 'active'
         JOIN users cu ON cu.id = rf.referred_id
         WHERE td.source IN ('trading_server', 'test_server', 'helogen') AND td.opened_at >= cu.created_at
           AND td.closed_at - td.opened_at >= interval '60 seconds'
           AND NOT EXISTS (SELECT 1 FROM partner_commissions pc WHERE pc.deal_id = td.id AND pc.level = 0)
         ORDER BY td.id LIMIT 5000
         ON CONFLICT (deal_id, level) DO NOTHING
         RETURNING deal_id, partner_id, client_id, volume_centilots, amount_minor, release_at),
       up AS (
         SELECT b.deal_id, b.partner_id AS source, 1 AS level, p.parent_id AS partner_id FROM base b JOIN partners p ON p.user_id = b.partner_id WHERE p.parent_id IS NOT NULL
         UNION ALL
         SELECT up.deal_id, up.source, up.level + 1, p.parent_id FROM up JOIN partners p ON p.user_id = up.partner_id WHERE p.parent_id IS NOT NULL AND up.level < 4),
       upper AS (
         INSERT INTO partner_commissions (deal_id, partner_id, client_id, volume_centilots, amount_minor, release_at, level, source_partner_id)
         SELECT b.deal_id, up.partner_id, b.client_id, b.volume_centilots, (b.amount_minor * s.share_bp) / 10000, b.release_at, up.level, up.source
         FROM up JOIN base b ON b.deal_id = up.deal_id
         JOIN ib_level_splits s ON s.level = up.level AND s.share_bp > 0
         JOIN partners pa ON pa.user_id = up.partner_id AND pa.status = 'active'
         WHERE up.partner_id <> b.client_id
         ON CONFLICT (deal_id, level) DO NOTHING RETURNING 1)
       SELECT (SELECT count(*) FROM base) AS n, (SELECT count(*) FROM upper) AS u`, [holdDays]);
    return Number(rows[0]?.n ?? 0);
  }
  async partnersDue(): Promise<string[]> {
    return (await this.q(
      `SELECT DISTINCT x.partner_id FROM (SELECT partner_id FROM partner_commissions WHERE status = 'held' AND release_at <= now()
                                          UNION ALL SELECT partner_id FROM partner_cpa WHERE status = 'held' AND release_at <= now()) x
       JOIN partners pa ON pa.user_id = x.partner_id AND pa.status = 'active' LIMIT 500`, [])).map((r) => String(r.partner_id));
  }

  /* ---------------- Step 19: plans and CPA ---------------- */
  /** Clients who now qualify for their partner's CPA (KYC is checked by the service). */
  async cpaCandidates(): Promise<{ clientId: string; partnerId: string; planCode: string; amountMinor: bigint }[]> {
    return (await this.q(
      `SELECT rf.referred_id, rf.referrer_id, pl.code, pl.cpa_minor FROM referrals rf
       JOIN partners pa ON pa.user_id = rf.referrer_id AND pa.status = 'active'
       JOIN partner_plans pl ON pl.code = pa.plan_code AND pl.cpa_minor > 0
       WHERE rf.kind = 'partner' AND rf.status = 'active' AND NOT EXISTS (SELECT 1 FROM partner_cpa x WHERE x.client_id = rf.referred_id)
         AND (SELECT coalesce(sum(d.amount_minor), 0) FROM deposits d WHERE d.user_id = rf.referred_id AND d.status = 'confirmed' AND d.currency = 'USD') >= pl.cpa_min_deposit_minor
       ORDER BY rf.created_at LIMIT 500`, []))
      .map((r) => ({ clientId: String(r.referred_id), partnerId: String(r.referrer_id), planCode: String(r.code), amountMinor: BigInt(String(r.cpa_minor)) }));
  }
  async addCpa(c: { clientId: string; partnerId: string; planCode: string; amountMinor: bigint }, holdDays: number): Promise<boolean> {
    try {
      return (await this.q(`INSERT INTO partner_cpa (client_id, partner_id, plan_code, amount_minor, release_at) VALUES ($1, $2, $3, $4, now() + make_interval(days => $5))
                            ON CONFLICT (client_id) DO NOTHING RETURNING client_id`, [c.clientId, c.partnerId, c.planCode, c.amountMinor.toString(), holdDays])).length === 1;
    } catch (e) {
      if (/qualified client/.test(String((e as Error).message))) return false; // changed meanwhile (plan, referral, deposits)
      throw e;
    }
  }
  async setPlan(userId: string, planCode: string | null, staffId: string): Promise<true | string> {
    if (!isUuid(userId) || (planCode !== null && !/^[a-z][a-z0-9-]{1,30}$/.test(planCode))) return 'Choose a plan.';
    if (planCode && !(await this.q(`SELECT 1 AS x FROM partner_plans WHERE code = $1`, [planCode])).length) return 'Choose a plan.';
    const r = await this.q(`UPDATE partners SET plan_code = $2, plan_set_by = $3, plan_set_at = NULL WHERE user_id = $1 AND plan_code IS DISTINCT FROM $2::text RETURNING user_id`, [userId, planCode, staffId]);
    return r.length === 1 ? true : 'Nothing changed.';
  }
  async plans(): Promise<PartnerPlan[]> {
    return (await this.q(`SELECT p.*, (SELECT count(*) FROM partners pa WHERE pa.plan_code = p.code)::int AS partners FROM partner_plans p ORDER BY p.code`, [])).map((r) => ({
      code: String(r.code), name: String(r.name), kind: r.kind as PartnerPlan['kind'], baseRate: Number(r.base_rate),
      rates: (typeof r.rates === 'string' ? JSON.parse(r.rates) : r.rates) as PartnerPlan['rates'],
      cpaMinor: BigInt(String(r.cpa_minor)), cpaMinDepositMinor: BigInt(String(r.cpa_min_deposit_minor)), partners: Number(r.partners), updatedAt: d(r.updated_at),
    }));
  }

  /* ---------------- customer views ---------------- */
  async referralsOf(referrerId: string): Promise<ReferralRow[]> {
    return (await this.q(`SELECT ${R_COLS} FROM referrals rf WHERE rf.referrer_id = $1 AND rf.kind = 'friend' ORDER BY rf.created_at DESC LIMIT 200`, [referrerId])).map(toReferral);
  }
  async rewardTotals(referrerId: string): Promise<{ heldMinor: bigint; paidMinor: bigint }> {
    const r = (await this.q(
      `SELECT coalesce(sum(reward_minor) FILTER (WHERE status = 'held'), 0) AS held, coalesce(sum(reward_minor) FILTER (WHERE status = 'paid'), 0) AS paid
       FROM referrals WHERE referrer_id = $1 AND kind = 'friend'`, [referrerId]))[0]!;
    return { heldMinor: BigInt(String(r.held)), paidMinor: BigInt(String(r.paid)) };
  }

  /* ---------------- partners ---------------- */
  async partner(userId: string): Promise<PartnerRow | null> {
    const r = (await this.q(`SELECT * FROM partners WHERE user_id = $1`, [userId]))[0];
    return r ? toPartner(r) : null;
  }
  async apply(userId: string, website: string, plan: string): Promise<boolean> {
    return (await this.q(`INSERT INTO partners (user_id, website, plan) VALUES ($1, $2, $3) ON CONFLICT (user_id) DO NOTHING RETURNING user_id`, [userId, website, plan])).length === 1;
  }

  /** Partner overview. Only this partner's own rows. */
  async partnerSummary(partnerId: string) {
    const r = (await this.q(
      `SELECT (SELECT count(*) FROM referrals WHERE referrer_id = $1 AND kind = 'partner') AS clients,
              (SELECT count(*) FROM referrals WHERE referrer_id = $1 AND kind = 'partner' AND status = 'active') AS active_clients,
              (SELECT coalesce(sum(volume_centilots), 0) FROM partner_commissions WHERE partner_id = $1 AND created_at > now() - interval '30 days') AS lots30,
              (SELECT coalesce(sum(amount_minor), 0) FROM partner_commissions WHERE partner_id = $1 AND status = 'held')
                + (SELECT coalesce(sum(amount_minor), 0) FROM partner_cpa WHERE partner_id = $1 AND status = 'held') AS held,
              (SELECT coalesce(sum(amount_minor), 0) FROM partner_commissions WHERE partner_id = $1 AND status = 'paid')
                + (SELECT coalesce(sum(amount_minor), 0) FROM partner_cpa WHERE partner_id = $1 AND status = 'paid') AS paid,
              (SELECT min(release_at) FROM partner_commissions WHERE partner_id = $1 AND status = 'held') AS next_release`, [partnerId]))[0]!;
    return { clients: Number(r.clients), activeClients: Number(r.active_clients), centilots30d: Number(r.lots30), heldMinor: BigInt(String(r.held)), paidMinor: BigInt(String(r.paid)), nextRelease: dn(r.next_release) };
  }
  /** Clients of a partner: NO name, email, phone or user id — the service turns `key` into a masked client number. */
  async partnerClients(partnerId: string): Promise<{ key: string; joinedAt: Date; country: string; status: string; centilots30d: number; commissionMinor: bigint }[]> {
    return (await this.q(
      `SELECT md5($1::text || ':' || rf.referred_id) AS key, rf.created_at, u.country, rf.status,
              (SELECT coalesce(sum(c.volume_centilots), 0) FROM partner_commissions c WHERE c.partner_id = $1::uuid AND c.client_id = rf.referred_id AND c.created_at > now() - interval '30 days') AS lots30,
              (SELECT coalesce(sum(c.amount_minor), 0) FROM partner_commissions c WHERE c.partner_id = $1::uuid AND c.client_id = rf.referred_id AND c.status <> 'blocked') AS commission
       FROM referrals rf JOIN users u ON u.id = rf.referred_id
       WHERE rf.referrer_id = $1::uuid AND rf.kind = 'partner' ORDER BY rf.created_at DESC LIMIT 500`, [partnerId]))
      .map((r) => ({ key: String(r.key), joinedAt: d(r.created_at), country: String(r.country), status: String(r.status), centilots30d: Number(r.lots30), commissionMinor: BigInt(String(r.commission)) }));
  }
  async partnerCommissions(partnerId: string, limit = 200): Promise<{ key: string; centilots: number; amountMinor: bigint; status: string; createdAt: Date; releaseAt: Date; paidAt: Date | null; level: number }[]> {
    return (await this.q(
      `SELECT md5($1::text || ':' || client_id) AS key, volume_centilots, amount_minor, status, created_at, release_at, paid_at, level
       FROM partner_commissions WHERE partner_id = $1::uuid ORDER BY created_at DESC, deal_id DESC, level LIMIT $2`, [partnerId, limit]))
      .map((r) => ({ key: String(r.key), centilots: Number(r.volume_centilots), amountMinor: BigInt(String(r.amount_minor)), status: String(r.status), createdAt: d(r.created_at), releaseAt: d(r.release_at), paidAt: dn(r.paid_at), level: Number(r.level ?? 0) }));
  }

  /* ---------------- staff ---------------- */
  async reviewQueue(): Promise<ReferralRow[]> {
    return (await this.q(
      `SELECT ${R_COLS} FROM referrals rf WHERE rf.status = 'review' OR (rf.status = 'blocked' AND rf.updated_at > now() - interval '30 days')
       ORDER BY rf.status = 'blocked', rf.updated_at DESC LIMIT 300`, [])).map(toReferral);
  }
  async referral(id: string): Promise<ReferralRow | null> {
    if (!isUuid(id)) return null;
    const r = (await this.q(`SELECT ${R_COLS} FROM referrals rf WHERE rf.id = $1`, [id]))[0];
    return r ? toReferral(r) : null;
  }
  /** Staff decision on a referral in review: friend → held (paid after its release date) or blocked; partner client → active or blocked. */
  async decide(id: string, staffId: string, approve: boolean): Promise<boolean> {
    if (!isUuid(id)) return false;
    return (await this.q(
      `UPDATE referrals SET status = CASE WHEN NOT $3 THEN 'blocked' WHEN kind = 'partner' THEN 'active' ELSE 'held' END,
         reason = CASE WHEN $3 THEN reason ELSE 'staff' END, decided_by = $2, updated_at = now()
       WHERE id = $1 AND status = 'review' RETURNING id`, [id, staffId, approve])).length === 1;
  }
  async partners(status?: PartnerRow['status']): Promise<PartnerRow[]> {
    return (await this.q(`SELECT * FROM partners WHERE ($1::text IS NULL OR status = $1) ORDER BY status = 'applied' DESC, applied_at DESC LIMIT 300`, [status ?? null])).map(toPartner);
  }
  /** Step 18: sets (or clears) a partner's upline. The database refuses loops, inactive uplines and too-deep trees. */
  async setParent(userId: string, parentId: string | null, staffId: string): Promise<true | string> {
    if (!isUuid(userId) || (parentId !== null && !isUuid(parentId))) return 'Choose a partner.';
    try {
      const r = await this.q(`UPDATE partners SET parent_id = $2, parent_set_by = $3, parent_set_at = NULL WHERE user_id = $1 AND parent_id IS DISTINCT FROM $2::uuid RETURNING user_id`, [userId, parentId, staffId]);
      return r.length === 1 ? true : 'Nothing changed.';
    } catch (e) {
      const m = String((e as Error).message);
      if (/a loop/.test(m)) return 'That partner is below this one, so it cannot be the upline.';
      if (/levels deep/.test(m)) return `The partner tree would be too deep. ${m.replace(/^.*(at most \d+ levels deep).*$/, 'It may be $1.')} Add a level first.`;
      if (/active partner/.test(m)) return 'The upline must be an active partner.';
      if (/own upline|not_own_parent/.test(m)) return 'A partner cannot be their own upline.';
      throw e;
    }
  }
  async levelSplits(): Promise<{ level: number; shareBp: number; updatedAt: Date }[]> {
    return (await this.q(`SELECT level, share_bp, updated_at FROM ib_level_splits ORDER BY level`, [])).map((r) => ({ level: Number(r.level), shareBp: Number(r.share_bp), updatedAt: d(r.updated_at) }));
  }
  async decidePartner(userId: string, staffId: string, to: 'active' | 'rejected' | 'suspended', rate: bigint | null, reason: string | null): Promise<boolean> {
    if (!isUuid(userId)) return false;
    try {
      return (await this.q(
        `UPDATE partners SET status = $3, rate_minor_per_lot = coalesce($4::bigint, rate_minor_per_lot), reason = $5, decided_by = $2, decided_at = now()
         WHERE user_id = $1 RETURNING user_id`, [userId, staffId, to, rate === null ? null : rate.toString(), reason])).length === 1;
    } catch (e) {
      if (/partner status cannot go|check constraint|violates/.test(String((e as Error).message))) return false;
      throw e;
    }
  }
}
