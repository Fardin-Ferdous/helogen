/**
 * Money: deposits, withdrawals, transfers, history, reconciliation.
 *
 * Rules (CLAUDE.md 1–5, roadmap Phase 4):
 *  - Amounts arrive as decimal TEXT ("100.50") and become integer minor units with no floats.
 *  - Every request carries an idempotency key: the same request twice has one effect.
 *  - Withdrawals: emergency stop switch, confirmed email (KYC replaces this in Phase 5), fresh
 *    "confirm it is you", 24 h pause after a security change, money only back to a route that was
 *    used to deposit (card routes capped at what came in through them), an admin (for large or risky ones)
 *    approvals above the limit. The balance check happens INSIDE the database statement.
 *  - Transfers: own accounts only, same currency; to other clients behind a feature flag (off).
 *  - Webhooks are verified, de-duplicated, and the amount is re-read from the provider.
 */
import { randomUUID, createHash } from 'node:crypto';
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
import type { LedgerRepo, LedgerAccount, Deposit, Withdrawal, HistoryRow, HistoryFilter, MarginSeen } from './repo.ts';
import { channelForMethod, cleanDestination, type PayoutChannel } from './payout.ts';
import { isUuid } from './repo.ts';
import { usdMinorFor } from './limits.ts';
import type { PaymentProvider, PaymentMethod } from './psp.ts';

export interface MoneyActor {
  user: { id: string; emailVerifiedAt: Date | null; status: string; country?: string };
  reauthOk: boolean;
  withdrawalLockedUntil: Date | null;
}
export interface TradingAccountInfo { id: string; number: string; currency: string; status: 'active' | 'archived'; nickname: string; typeName: string }
export interface Controls {
  /** Emergency stop switches (packages/flags). */
  /** Emergency stop switches (an admin approves; shared through the database since Phase 6). */
  paused(key: 'pause_withdrawals' | 'pause_deposits' | 'pause_transfers' | 'read_only_mode'): boolean | Promise<boolean>;
  /** Feature flags (packages/flags). */
  flag(key: string, ctx: { subjectId: string; country?: string }): boolean;
}
/**
 * Verification / AML rules from outside this package (packages/kyc), wired by the app.
 * Without it (tests of money alone) no verification limits apply.
 */
export interface Compliance {
  allowance(userId: string): Promise<{
    deposit: 'ok' | 'level' | 'expired' | 'review';
    withdraw: 'ok' | 'verify' | 'review';
    transfer: 'ok' | 'expired' | 'review' | 'verify';
    /** Verification level; picks the withdrawal limits (Step 12). Missing = 'full'. */
    level?: 'none' | 'basic' | 'full';
    /** Total deposit cap until fully verified (null = no verification cap). */
    depositCap: { capMicroUsd: bigint; ratesJson: string } | null;
  }>;
  /** Called before a withdrawal is created; true = it needs two staff approvals whatever the amount. */
  withdrawalRisk(userId: string, amountMinor: bigint, currency: string): Promise<{ extraReview: boolean }>;
  /** Called after money arrives (AML rules). Errors make the provider retry the webhook. */
  afterDeposit(userId: string): Promise<void>;
}
export interface MoneyConfig {
  compliance?: Compliance;
  repo: LedgerRepo;
  providers: readonly PaymentProvider[];
  controls: Controls;
  /** Withdrawals above this need two staff approvals. Per currency, minor units. */
  approvalLimitMinor?: Record<string, bigint>;
  /** Wallet currency for each customer. */
  walletCurrency?: string;
  /**
   * Payouts (Step 11): the channels a payout provider is connected for, and how to seal a customer's destination.
   * Deposit routes whose method maps to one of these channels become withdrawal routes.
   */
  payouts?: { channels(): readonly PayoutChannel[]; seal(destination: string, userId: string): string };
  /**
   * Withdrawal limits (Step 12): fixed rates in micro-USD per minor unit, rounded up, used only to count limits across
   * currencies (the apps pass the verification rates). A currency without a rate cannot be withdrawn. Default: USD only.
   */
  limitRatesMicroUsd?: Readonly<Record<string, bigint>>;
  /**
   * Free margin (Step 14): values the open trades of one of this owner's trading accounts at live prices: their ids,
   * their floating result in the account's minor units (net of commission and swap), and whether every one had a fresh
   * price. Without it, money cannot leave a trading account that has open trades (the rule before Step 14).
   */
  openTrades?: (userId: string, tradingAccountId: string) => Promise<{ openIds: string[]; floatingMinor: bigint; priced: boolean } | null>;
}

export const MONEY_MESSAGES = {
  amount: 'Enter an amount like 100 or 100.50.',
  tooSmall: 'This amount is below the minimum.',
  tooBig: 'This amount is above the maximum.',
  method: 'Choose a payment method.',
  account: 'Choose an account.',
  currency: 'This method does not support this currency.',
  notFound: 'Not found.',
  insufficient: 'Not enough money in this account.',
  paused: 'This is paused for safety right now. Please try again later.',
  verify: 'Confirm your email before withdrawing.',
  reauth: 'Please confirm it is you first.',
  locked: 'Withdrawals are paused for 24 hours after a security change.',
  route: 'Withdraw to a method you used to deposit.',
  routeCap: 'This method can receive at most what you deposited with it.',
  earningsWallet: 'Partner earnings leave from your wallet. Choose the wallet.',
  earningsCap: 'This is more than your partner earnings left to withdraw.',
  sameAccount: 'Choose two different accounts.',
  sameCurrency: 'Both accounts must use the same currency.',
  notEnabled: 'Transfers to other clients are not available yet.',
  cannotCancel: 'This withdrawal can no longer be cancelled.',
  kycLevel: 'Verify your NID to deposit. Our team checks it.',
  kycCap: 'Deposit limit reached for unverified accounts. Verify your NID to add more.',
  kycExpired: 'Verification time is over. Verify your identity and address to continue.',
  kycReview: 'Your account is under review. Please contact support.',
  kycVerify: 'Verify your NID first. Our team checks it.',
  busy: 'Something went wrong. Please try again.',
  openTrades: 'Close your open trades on this account first.',
  freeMargin: 'Your open trades need this money. Take less or close trades.',
  marginPrice: 'Prices are delayed, so we cannot check your trades. Try again soon.',
  limitOnce: 'This is more than you can withdraw at once. Try a smaller amount.',
  limitDay: 'This goes over your daily withdrawal limit. Try less, or wait a day.',
  limitMonth: 'This goes over your 30-day withdrawal limit. Contact support for help.',
  limitCount: 'You made the most withdrawals allowed today. Try again tomorrow.',
  limitCurrency: 'Withdrawals in this currency are not open yet.',
  feeConfirm: 'There is a fee for this withdrawal. Check it and confirm.',
  feeChanged: 'The fee just changed. Check the new fee and confirm.',
  feeTooBig: 'This amount is too small to cover the fee.',
} as const;

type Fail<C extends string> = { ok: false; code: C; message: string };
const fail = <C extends string>(code: C, message: string): Fail<C> => ({ ok: false, code, message });

export function minorDigits(currency: string): number { return currency === 'JPY' ? 0 : 2; }

/** "100", "100.5", "100.50" → 10050n (USD). Anything else (minus, letters, 1e5, too many decimals) → null. */
export function parseAmount(raw: unknown, currency: string): bigint | null {
  const s = String(raw ?? '').trim().replace(/,/g, '');
  const digits = minorDigits(currency);
  const re = digits ? new RegExp(`^(\\d{1,12})(?:\\.(\\d{1,${digits}}))?$`) : /^(\d{1,12})$/;
  const m = re.exec(s);
  if (!m) return null;
  const value = BigInt(m[1]!) * 10n ** BigInt(digits) + BigInt((m[2] ?? '').padEnd(digits, '0') || '0');
  return value > 0n ? value : null;
}

export function formatMinor(minor: bigint, currency: string): string {
  const digits = minorDigits(currency);
  const neg = minor < 0n; const abs = neg ? -minor : minor;
  const s = abs.toString().padStart(digits + 1, '0');
  return `${neg ? '-' : ''}${digits ? `${s.slice(0, -digits)}.${s.slice(-digits)}` : s}`;
}

const goodKey = (k: unknown): k is string => typeof k === 'string' && /^[A-Za-z0-9_-]{16,100}$/.test(k);

export interface MoneyAccount extends LedgerAccount { label: string; number: string | null }

export class MoneyService {
  private readonly providers = new Map<string, PaymentProvider>();
  private readonly walletCurrency: string;
  constructor(private readonly cfg: MoneyConfig) {
    for (const p of cfg.providers) this.providers.set(p.id, p);
    this.walletCurrency = cfg.walletCurrency ?? 'USD';
  }

  methods(): PaymentMethod[] { return [...this.providers.values()].flatMap((p) => p.methods); }
  private method(id: unknown): PaymentMethod | undefined { return this.methods().find((m) => m.id === id); }
  private approvalsFor(amount: bigint, currency: string) {
    const limit = this.cfg.approvalLimitMinor?.[currency] ?? 100_000n; // default 1,000.00
    return amount > limit ? 1 : 0; // 1 = an admin must approve it (owner, 2026-12-13)
  }

  /** Makes sure the wallet and a ledger account for each real trading account exist; returns them with balances. */
  async accounts(actor: MoneyActor, trading: readonly TradingAccountInfo[]): Promise<MoneyAccount[]> {
    await this.cfg.repo.ensureWallet(actor.user.id, this.walletCurrency);
    for (const t of trading) await this.cfg.repo.ensureTrading(actor.user.id, t.id, t.currency);
    const byId = new Map(trading.map((t) => [t.id, t]));
    return (await this.cfg.repo.customerAccounts(actor.user.id)).map((a) => {
      const t = a.tradingAccountId ? byId.get(a.tradingAccountId) : undefined;
      return { ...a, label: a.kind === 'wallet' ? 'Wallet' : t ? `${t.nickname || t.typeName}` : 'Trading account', number: t?.number ?? null };
    });
  }

  /* ================= Deposits ================= */
  async startDeposit(actor: MoneyActor, raw: { accountId: unknown; amount: unknown; method: unknown; idempotencyKey: unknown }) {
    if ((await this.cfg.controls.paused('pause_deposits')) || (await this.cfg.controls.paused('read_only_mode'))) return fail('paused', MONEY_MESSAGES.paused);
    if (!goodKey(raw.idempotencyKey)) return fail('busy', MONEY_MESSAGES.busy);
    const method = this.method(raw.method);
    if (!method) return fail('method', MONEY_MESSAGES.method);
    const account = (await this.cfg.repo.customerAccounts(actor.user.id)).find((a) => a.id === raw.accountId);
    if (!account) return fail('account', MONEY_MESSAGES.account);
    if (!method.currencies.includes(account.currency)) return fail('currency', MONEY_MESSAGES.currency);
    const amount = parseAmount(raw.amount, account.currency);
    if (amount === null) return fail('amount', MONEY_MESSAGES.amount);
    if (amount < method.minMinor) return fail('amount', MONEY_MESSAGES.tooSmall);
    if (amount > method.maxMinor) return fail('amount', MONEY_MESSAGES.tooBig);
    let cap: { capMicroUsd: bigint; ratesJson: string } | null = null;
    if (this.cfg.compliance) {
      const a = await this.cfg.compliance.allowance(actor.user.id);
      if (a.deposit === 'level') return fail('kyc_level', MONEY_MESSAGES.kycLevel);
      if (a.deposit === 'expired') return fail('kyc_expired', MONEY_MESSAGES.kycExpired);
      if (a.deposit === 'review') return fail('kyc_review', MONEY_MESSAGES.kycReview);
      cap = a.depositCap;
    }
    const provider = this.providers.get(method.provider)!;
    await this.cfg.repo.ensureClearing(provider.id, account.currency);
    const d = await this.cfg.repo.createDeposit({ userId: actor.user.id, accountId: account.id, amountMinor: amount, currency: account.currency, provider: provider.id, method: method.id, idempotencyKey: `dep:${actor.user.id}:${raw.idempotencyKey}`, cap });
    if (d === 'not_found') return fail('account', MONEY_MESSAGES.account);
    if (d === 'cap') return fail('kyc_cap', MONEY_MESSAGES.kycCap);
    if (d.status !== 'created') return { ok: true as const, deposit: d, redirectUrl: null }; // same request again: no second checkout
    const checkout = await provider.createCheckout({ depositId: d.id, amountMinor: d.amountMinor, currency: d.currency, method: d.method });
    await this.cfg.repo.depositPending(d.id, checkout.providerRef);
    return { ok: true as const, deposit: { ...d, status: 'pending' as const, providerRef: checkout.providerRef }, redirectUrl: checkout.redirectUrl };
  }

  async cancelDeposit(actor: MoneyActor, id: unknown) {
    const d = typeof id === 'string' ? await this.cfg.repo.getDeposit(actor.user.id, id).catch(() => null) : null;
    const provider = d ? this.providers.get(d.provider) : undefined;
    if (d && d.providerRef && provider?.cancelPayment && !(await provider.cancelPayment(d.providerRef))) return fail('not_found', MONEY_MESSAGES.notFound);
    return (await this.cfg.repo.failDeposit(String(id), 'Cancelled by client', actor.user.id)) ? { ok: true as const } : fail('not_found', MONEY_MESSAGES.notFound);
  }

  getDeposit(actor: MoneyActor, id: unknown): Promise<Deposit | null> { return this.cfg.repo.getDeposit(actor.user.id, String(id ?? '')); }

  /* ================= Webhooks ================= */
  /**
   * Called by the webhook route with the RAW body. Answers 'ok' for valid events (also for replays,
   * so the provider stops retrying) and 'rejected' for anything unverified.
   */
  async handleWebhook(providerId: string, rawBody: string, headers: { signature: string | null; timestamp: string | null }, nowMs = Date.now()): Promise<'ok' | 'rejected' | 'ignored'> {
    const provider = this.providers.get(providerId);
    if (!provider) return 'rejected';
    const event = provider.verifyWebhook(rawBody, headers, nowMs);
    if (!event) return 'rejected';
    if (await this.cfg.repo.eventSeen(providerId, event.eventId)) return 'ignored';
    // Apply first, then remember the event: if applying fails, the provider's retry is not ignored.
    // Applying twice is harmless anyway (every state change only happens from the right state).
    const result = await this.applyEvent(provider, event);
    await this.cfg.repo.firstTimeEvent(providerId, event.eventId);
    return result;
  }

  /**
   * For providers without webhooks (MetaMask: the chain is the source of truth). Re-reads the payment from the
   * provider and applies it like a webhook would. Only the deposit's owner can ask (others get 'ignored').
   */
  async syncDeposit(actor: MoneyActor, providerId: string, ref: string): Promise<'ok' | 'ignored'> {
    const provider = this.providers.get(providerId);
    const deposit = provider ? await this.cfg.repo.depositByRef(ref) : null;
    if (!provider || !deposit || deposit.userId !== actor.user.id || deposit.provider !== providerId || deposit.status !== 'pending') return 'ignored';
    const truth = await provider.getPayment(ref);
    if (!truth || truth.status === 'pending') return 'ignored';
    return this.applyEvent(provider, { type: truth.status === 'succeeded' ? 'payment.succeeded' : 'payment.failed', ref });
  }

  /** Staff side (no customer): re-reads a payment from its provider and applies the result (manual deposits after review). */
  async settle(providerId: string, ref: string): Promise<'ok' | 'ignored'> {
    const provider = this.providers.get(providerId);
    if (!provider) return 'ignored';
    const truth = await provider.getPayment(ref);
    if (!truth || truth.status === 'pending') return 'ignored';
    return this.applyEvent(provider, { type: truth.status === 'succeeded' ? 'payment.succeeded' : 'payment.failed', ref });
  }

  /**
   * A staff vote on a manual (bank / e-wallet) deposit. The provider records the vote and decides (an admin (for large or risky ones)
   * above the limit); the deposit is then settled through the normal path (ledger credit, AML rules) exactly once.
   */
  async reviewManualDeposit(staffId: string, depositId: string, vote: 'approve' | 'reject', note: string | null) {
    const provider = this.providers.get('manual') as (PaymentProvider & { review?: (s: string, r: string, v: 'approve' | 'reject', n: string | null) => Promise<string> }) | undefined;
    if (!provider?.review) return fail('not_found', MONEY_MESSAGES.notFound);
    const d = await this.cfg.repo.depositById(depositId);
    if (!d || d.provider !== 'manual' || !d.providerRef || d.status !== 'pending') return fail('not_found', MONEY_MESSAGES.notFound);
    const result = await provider.review(staffId, d.providerRef, vote, note);
    if (result === 'approved' || result === 'rejected') await this.settle('manual', d.providerRef);
    return { ok: true as const, result };
  }

  private async applyEvent(provider: PaymentProvider, event: { type: string; ref: string }): Promise<'ok' | 'ignored'> {
    const providerId = provider.id;
    if (event.type === 'payment.succeeded' || event.type === 'payment.failed') {
      const deposit = await this.cfg.repo.depositByRef(event.ref);
      const truth = await provider.getPayment(event.ref); // never trust the webhook body alone
      if (!deposit || !truth || deposit.provider !== providerId) return 'ignored';
      if (truth.status === 'succeeded') {
        await this.cfg.repo.confirmDeposit(deposit.id, { amountMinor: truth.amountMinor, currency: truth.currency, providerRef: truth.ref, route: truth.route, payerHash: truth.payerFingerprint ? sha256(`${providerId}:${truth.payerFingerprint}`) : null });
        // AML rules run before the event is recorded as seen: if they fail, the provider's retry runs them again.
        if (this.cfg.compliance) await this.cfg.compliance.afterDeposit(deposit.userId);
      } else if (truth.status === 'failed') {
        await this.cfg.repo.failDeposit(deposit.id, 'Payment failed at provider');
      }
      return 'ok';
    }
    const w = await this.cfg.repo.withdrawalByRef(event.ref);
    const truth = await provider.getPayout(event.ref);
    if (!w || !truth || w.provider !== providerId) return 'ignored';
    if (truth.status === 'completed') await this.cfg.repo.completeWithdrawal(w.id, { amountMinor: truth.amountMinor, currency: truth.currency, providerRef: truth.ref });
    else if (truth.status === 'failed') await this.cfg.repo.releaseWithdrawal(w.id, 'rejected', { reason: 'Payout failed at provider' });
    return 'ok';
  }

  /* ================= Withdrawals ================= */
  /** The payout channel that pays this method back, if one is connected (Step 11). */
  private payoutChannel(m: PaymentMethod | undefined): PayoutChannel | null {
    if (!m || !this.cfg.payouts) return null;
    const ch = channelForMethod(m);
    return ch && this.cfg.payouts.channels().includes(ch) ? ch : null;
  }
  async withdrawalRoutes(actor: MoneyActor) {
    const routes = (await this.cfg.repo.routes(actor.user.id)).filter((r) => {
      const m = this.method(r.method);
      // A route whose method was removed cannot be used (requestWithdrawal refuses it), so it is not offered.
      return !!m && (this.payoutChannel(m) !== null || (!m.depositOnly && r.provider !== 'onchain'));
    }).map((r) => {
      const m = this.method(r.method);
      const channel = this.payoutChannel(m);
      return { ...r, name: m?.name ?? r.method, kind: m?.kind ?? null, asset: m?.asset ?? null, network: m?.network ?? null, capped: m?.capToDeposits ?? true,
        availableMinor: m?.capToDeposits ? (r.depositedMinor - r.withdrawnMinor > 0n ? r.depositedMinor - r.withdrawnMinor : 0n) : null,
        payoutChannel: channel, needsDestination: channel !== null && channel !== 'card', earnings: false };
    });
    // Step 20: partner earnings may also leave from the USD wallet through any payout method that sends to a destination
    // the customer gives (never a card). Capped at the earnings not yet withdrawn; the database checks it again.
    const earned = await this.cfg.repo.partnerEarningsAvailable(actor.user.id);
    if (earned <= 0n) return routes;
    for (const m of this.methods()) {
      const channel = this.payoutChannel(m);
      if (!channel || channel === 'card' || m.depositOnly || !m.currencies.includes('USD')) continue;
      routes.push({ provider: m.provider, method: m.id, route: `earnings:${m.id}`, currency: 'USD', depositedMinor: 0n, withdrawnMinor: 0n,
        name: `${m.name} (partner earnings)`, kind: m.kind, asset: m.asset ?? null, network: m.network ?? null, capped: true,
        availableMinor: earned, payoutChannel: channel, needsDestination: true, earnings: true });
    }
    return routes;
  }

  async requestWithdrawal(actor: MoneyActor, raw: { accountId: unknown; amount: unknown; route: unknown; idempotencyKey: unknown; destination?: unknown; acceptFee?: unknown }) {
    if ((await this.cfg.controls.paused('pause_withdrawals')) || (await this.cfg.controls.paused('read_only_mode'))) return fail('paused', MONEY_MESSAGES.paused);
    // Owner, 2026-12-13: sign-in already proves the email (Google, or the sign-up code), so a separate email
    // confirmation is not asked unless staff switch on money.require_verified_email. Re-auth, the KYC check, the lock
    // after security changes and the route rules below stay as they were.
    if (!actor.user.emailVerifiedAt && this.cfg.controls.flag('money.require_verified_email', { subjectId: actor.user.id, country: actor.user.country })) return fail('verify', MONEY_MESSAGES.verify);
    if (!actor.reauthOk) return fail('reauth', MONEY_MESSAGES.reauth);
    if (actor.withdrawalLockedUntil) return fail('locked', MONEY_MESSAGES.locked);
    if (!goodKey(raw.idempotencyKey)) return fail('busy', MONEY_MESSAGES.busy);
    const account = (await this.cfg.repo.customerAccounts(actor.user.id)).find((a) => a.id === raw.accountId);
    if (!account) return fail('account', MONEY_MESSAGES.account);
    const amount = parseAmount(raw.amount, account.currency);
    if (amount === null) return fail('amount', MONEY_MESSAGES.amount);
    const route = (await this.withdrawalRoutes(actor)).find((r) => r.route === raw.route && r.currency === account.currency);
    if (!route) return fail('route', MONEY_MESSAGES.route);
    const method = this.method(route.method);
    if (!method) return fail('route', MONEY_MESSAGES.route);
    if (amount < method.minMinor) return fail('amount', MONEY_MESSAGES.tooSmall);
    if (amount > method.maxMinor) return fail('amount', MONEY_MESSAGES.tooBig);
    if (route.earnings && account.kind !== 'wallet') return fail('earnings_wallet', MONEY_MESSAGES.earningsWallet);
    if (route.earnings && route.availableMinor !== null && amount > route.availableMinor) return fail('earnings_cap', MONEY_MESSAGES.earningsCap);
    if (route.availableMinor !== null && amount > route.availableMinor) return fail('route_cap', MONEY_MESSAGES.routeCap);
    let payout: { channel: string; destinationSealed: string | null; destinationHint: string | null } | undefined;
    if (route.earnings && !(route.payoutChannel && this.cfg.payouts)) return fail('route', MONEY_MESSAGES.route);
    if (route.payoutChannel && this.cfg.payouts) {
      const d = cleanDestination(route.payoutChannel, raw.destination);
      if (typeof d === 'string') return fail('destination', d);
      payout = { channel: route.payoutChannel, destinationSealed: d ? this.cfg.payouts.seal(d.value, actor.user.id) : null, destinationHint: d?.hint ?? null };
    }
    let approvals = this.approvalsFor(amount, account.currency);
    let kycLevel: 'none' | 'basic' | 'full' = 'full';
    if (this.cfg.compliance) {
      const a = await this.cfg.compliance.allowance(actor.user.id);
      if (a.withdraw === 'verify') return fail('kyc_verify', MONEY_MESSAGES.kycVerify);
      if (a.withdraw === 'review') return fail('kyc_review', MONEY_MESSAGES.kycReview);
      kycLevel = a.level ?? 'full';
      if ((await this.cfg.compliance.withdrawalRisk(actor.user.id, amount, account.currency)).extraReview) approvals = Math.max(approvals, 1);
    }
    // Step 12: the limits count USD cents at a fixed rate (saved with the withdrawal); the database checks them.
    const rate = (this.cfg.limitRatesMicroUsd ?? { USD: 10_000n })[account.currency];
    if (!rate || rate <= 0n) return fail('limit_currency', MONEY_MESSAGES.limitCurrency);
    const limits = { kycLevel, usdMinor: usdMinorFor(amount, rate), rateMicroUsd: rate };
    // Step 13: the fee is part of the amount. A customer sees it and confirms it (acceptFee = the fee they saw)
    // before anything is held; the database works it out again when the withdrawal is written.
    const fee = await this.cfg.repo.withdrawalFee(payout?.channel ?? null, account.currency, amount);
    if (fee.feeMinor >= amount) return fail('amount', MONEY_MESSAGES.feeTooBig);
    if (fee.feeMinor > 0n && String(raw.acceptFee ?? '') !== fee.feeMinor.toString()) {
      return { ...fail('fee_confirm', MONEY_MESSAGES.feeConfirm), feeMinor: fee.feeMinor, receiveMinor: amount - fee.feeMinor, currency: account.currency };
    }

    await this.cfg.repo.ensureHold(account.currency, actor.user.id);
    // Step 14: from a trading account with open trades, only free margin may leave (valued now, checked in the statement).
    let w: Awaited<ReturnType<LedgerRepo['requestWithdrawal']>> = 'changed';
    for (let i = 0; i < 3 && w === 'changed'; i++) {
      const margin = await this.marginFor(actor.user.id, account);
      if (margin === 'open_trades') return fail('open_trades', MONEY_MESSAGES.openTrades);
      if (margin === 'no_price') return fail('margin_price', MONEY_MESSAGES.marginPrice);
      w = await this.cfg.repo.requestWithdrawal({
        userId: actor.user.id, accountId: account.id, amountMinor: amount, currency: account.currency, provider: route.provider, method: route.method,
        route: route.route, approvalsNeeded: approvals, idempotencyKey: `wd:${actor.user.id}:${raw.idempotencyKey}`,
        capToDeposits: method.capToDeposits, payout, limits, fee, margin,
      });
    }
    if (w === 'changed') return fail('busy', MONEY_MESSAGES.busy);
    if (w === 'margin') return fail('free_margin', MONEY_MESSAGES.freeMargin);
    if (w === 'insufficient') return fail('insufficient', MONEY_MESSAGES.insufficient);
    if (w === 'limit_per_tx') return fail('limit', MONEY_MESSAGES.limitOnce);
    if (w === 'limit_daily') return fail('limit', MONEY_MESSAGES.limitDay);
    if (w === 'limit_monthly') return fail('limit', MONEY_MESSAGES.limitMonth);
    if (w === 'limit_count') return fail('limit', MONEY_MESSAGES.limitCount);
    if (w === 'fee_changed') return fail('fee_changed', MONEY_MESSAGES.feeChanged);
    if (w === 'fee_too_big') return fail('amount', MONEY_MESSAGES.feeTooBig);
    if (w === 'earnings_short') return fail('earnings_cap', MONEY_MESSAGES.earningsCap);
    // The account was checked above, so "nothing inserted" here means the card cap was hit by a request racing this one.
    if (w === 'not_found') return method.capToDeposits ? fail('route_cap', MONEY_MESSAGES.routeCap) : fail('account', MONEY_MESSAGES.account);
    if (w.status === 'approved' && !w.providerRef) await this.payout(w);
    return { ok: true as const, withdrawal: (await this.cfg.repo.getWithdrawal(actor.user.id, w.id))! };
  }

  private async payout(w: Withdrawal) {
    if (w.payoutChannel) return; // Step 11: the database queued its payout; the payout worker sends it.
    const provider = this.providers.get(w.provider);
    if (!provider) return;
    await this.cfg.repo.ensureClearing(provider.id, w.currency);
    const { providerRef } = await provider.createPayout({ withdrawalId: w.id, amountMinor: w.amountMinor - w.feeMinor, currency: w.currency, route: w.route });
    await this.cfg.repo.withdrawalSent(w.id, providerRef);
  }

  async cancelWithdrawal(actor: MoneyActor, id: unknown) {
    return (await this.cfg.repo.releaseWithdrawal(String(id ?? ''), 'cancelled', { userId: actor.user.id, reason: 'Cancelled by client' }))
      ? { ok: true as const } : fail('cannot_cancel', MONEY_MESSAGES.cannotCancel);
  }

  getWithdrawal(actor: MoneyActor, id: unknown): Promise<Withdrawal | null> { return this.cfg.repo.getWithdrawal(actor.user.id, String(id ?? '')); }

  /**
   * Staff (Phase 6 screens). A withdrawal held for review moves only after an ADMIN approves it; a finance approval is
   * recorded first if finance looks at it before the admin does. Never the customer. The database checks it too (0053).
   */
  async approveWithdrawal(staffId: string, id: string): Promise<{ ok: true; approved: boolean } | Fail<'not_found'>> {
    const n = await this.cfg.repo.addApproval(id, staffId);
    if (n === null) return fail('not_found', MONEY_MESSAGES.notFound);
    const approved = await this.cfg.repo.approveIfEnough(id);
    if (approved) await this.payout((await this.cfg.repo.getWithdrawal(null, id))!);
    return { ok: true, approved };
  }
  async rejectWithdrawal(_staffId: string, id: string, reason: string) {
    return (await this.cfg.repo.releaseWithdrawal(id, 'rejected', { reason })) ? { ok: true as const } : fail('not_found', MONEY_MESSAGES.notFound);
  }

  /**
   * Step 14: the open trades of a trading account as the server values them now. No open trades: nothing to value.
   * Open trades without a valuer: 'open_trades' (money stays until they close). A trade without a fresh price: 'no_price'.
   */
  private async marginFor(userId: string, account: LedgerAccount): Promise<MarginSeen | 'open_trades' | 'no_price'> {
    if (account.kind !== 'trading' || !account.tradingAccountId || !(await this.cfg.repo.hasOpenTrades(account.id))) return { openIds: [], floatingMinor: 0n };
    const v = this.cfg.openTrades ? await this.cfg.openTrades(userId, account.tradingAccountId) : null;
    if (!v) return 'open_trades';
    if (!v.priced) return 'no_price';
    return { openIds: v.openIds, floatingMinor: v.floatingMinor };
  }

  /* ================= Transfers ================= */
  async transfer(actor: MoneyActor, raw: { fromId: unknown; toId: unknown; amount: unknown; idempotencyKey: unknown; toClient?: unknown }) {
    if ((await this.cfg.controls.paused('pause_transfers')) || (await this.cfg.controls.paused('read_only_mode'))) return fail('paused', MONEY_MESSAGES.paused);
    if (raw.toClient && !this.cfg.controls.flag('transfer.to_other_clients', { subjectId: actor.user.id, country: actor.user.country })) return fail('not_enabled', MONEY_MESSAGES.notEnabled);
    if (raw.toClient) return fail('not_enabled', MONEY_MESSAGES.notEnabled); // built with its own safety review when the flag is turned on
    if (!goodKey(raw.idempotencyKey)) return fail('busy', MONEY_MESSAGES.busy);
    if (raw.fromId === raw.toId) return fail('same', MONEY_MESSAGES.sameAccount);
    const mine = await this.cfg.repo.customerAccounts(actor.user.id);
    const from = mine.find((a) => a.id === raw.fromId);
    const to = mine.find((a) => a.id === raw.toId);
    if (!from || !to) return fail('account', MONEY_MESSAGES.account);
    if (from.currency !== to.currency) return fail('currency', MONEY_MESSAGES.sameCurrency);
    const amount = parseAmount(raw.amount, from.currency);
    if (amount === null) return fail('amount', MONEY_MESSAGES.amount);
    if (this.cfg.compliance) {
      const a = await this.cfg.compliance.allowance(actor.user.id);
      if (a.transfer === 'verify') return fail('kyc_verify', MONEY_MESSAGES.kycVerify);
      if (a.transfer === 'expired') return fail('kyc_expired', MONEY_MESSAGES.kycExpired);
      if (a.transfer === 'review') return fail('kyc_review', MONEY_MESSAGES.kycReview);
    }
    // Step 14: from a trading account with open trades, only free margin may move.
    let t: Awaited<ReturnType<LedgerRepo['transfer']>> = 'changed';
    for (let i = 0; i < 3 && t === 'changed'; i++) {
      const margin = await this.marginFor(actor.user.id, from);
      if (margin === 'open_trades') return fail('open_trades', MONEY_MESSAGES.openTrades);
      if (margin === 'no_price') return fail('margin_price', MONEY_MESSAGES.marginPrice);
      t = await this.cfg.repo.transfer({ userId: actor.user.id, fromId: from.id, toId: to.id, amountMinor: amount, idempotencyKey: `tr:${actor.user.id}:${raw.idempotencyKey}`, margin });
    }
    if (t === 'changed') return fail('busy', MONEY_MESSAGES.busy);
    if (t === 'margin') return fail('free_margin', MONEY_MESSAGES.freeMargin);
    if (t === 'insufficient') return fail('insufficient', MONEY_MESSAGES.insufficient);
    if (t === 'not_found') return fail('account', MONEY_MESSAGES.account);
    return { ok: true as const, transfer: t };
  }

  /* ================= History ================= */
  history(actor: MoneyActor, f: HistoryFilter = {}): Promise<HistoryRow[]> { return this.cfg.repo.history(actor.user.id, f); }

  /** CSV with plain text cells; cells that a spreadsheet could run as a formula are neutralised. */
  async historyCsv(actor: MoneyActor, f: HistoryFilter = {}, labels: Map<string, string> = new Map()): Promise<string> {
    const cell = (v: string) => {
      // A plain number (also negative) stays a number; any other cell that a spreadsheet could run as a formula gets a '.
      const safe = /^-?\d+(\.\d+)?$/.test(v) ? v : /^[=+\-@\t\r|%]/.test(v) ? `'${v}` : v;
      return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    const rows = await this.history(actor, { ...f, limit: 5000 });
    const lines = [['Date (UTC)', 'Type', 'Status', 'Amount', 'Currency', 'Account', 'To account', 'Method', 'Reference'].join(',')];
    for (const r of rows) {
      lines.push([r.createdAt.toISOString(), r.type, r.status, formatMinor(r.amountMinor, r.currency), r.currency, labels.get(r.accountId) ?? r.accountId,
        r.toAccountId ? labels.get(r.toAccountId) ?? r.toAccountId : '', r.route ?? r.method ?? '', r.id].map((v) => cell(String(v))).join(','));
    }
    return lines.join('\r\n') + '\r\n';
  }

  /* ================= Reconciliation ================= */
  async reconcile() {
    const report = await this.cfg.repo.reconcile();
    return { ...report, ok: report.problems.length === 0, at: new Date() };
  }

  newIdempotencyKey(): string { return randomUUID().replace(/-/g, ''); }
  isUuid = isUuid;
}
