/**
 * SocialService: strategies (providers), copying (investors) and the copy engine.
 *
 * Rules:
 *  - A provider runs a strategy on their own active REAL account and must be fully verified (they earn fees).
 *  - An investor copies with money from their wallet; nobody copies their own strategy (app + database).
 *  - The fee rate is fixed per investment at start; fees only on profit above the high-water mark, weekly and at stop.
 *  - Investor stop-loss: when copy equity falls to the level they chose, copying stops and the rest goes back.
 *  - Emergency switch "pause_copy_trading" (and read-only mode) stops new copies and the engine.
 * Errors are codes; the website turns them into words.
 */
import { randomUUID } from 'node:crypto';
import { LedgerRepo, parseAmount } from '@helogen/money';
import { cleanText } from '@helogen/insight';
import { SocialRepo, type Strategy } from './repo.ts';
import { strategyStats, hasTrackRecord, isoWeek, weekStart, type StrategyStats } from './maths.ts';

export type SocialError = 'not_found' | 'paused' | 'verify' | 'verify_full' | 'own' | 'below_min' | 'insufficient' | 'exists' | 'invalid' | 'name_taken' | 'stop_loss';
export type Result<T> = ({ ok: true } & T) | { ok: false; error: SocialError };
const fail = (error: SocialError) => ({ ok: false as const, error });

export interface SocialCompliance {
  allowance(userId: string): Promise<{ transfer: 'ok' | 'expired' | 'review' | 'verify'; withdraw: 'ok' | 'verify' | 'review' }>;
}
export interface SocialConfig {
  repo: SocialRepo;
  ledger: LedgerRepo;
  /** Emergency switches (pause_copy_trading, read_only_mode). */
  paused(key: 'pause_copy_trading' | 'read_only_mode'): boolean | Promise<boolean>;
  compliance?: SocialCompliance;
  now?: () => number;
  /** Most deals copied into one investment per engine run (keeps one run short; the next run continues). */
  maxPerRun?: number;
}
export interface Actor { userId: string; emailVerified: boolean }
export interface StrategyView extends Strategy { stats: StrategyStats; trackRecord: boolean }

export const SOCIAL_LIMITS = { commissionMaxPct: 50, minInvestmentMajor: 10, maxMinInvestmentMajor: 1_000_000, statsDays: 90 } as const;
const NAME = /^[\p{L}\p{N}][\p{L}\p{N} .-]{1,38}[\p{L}\p{N}.]$/u;

export class SocialService {
  private readonly now: () => number;
  constructor(private readonly cfg: SocialConfig) { this.now = cfg.now ?? Date.now; }
  private async isPaused() { return (await this.cfg.paused('pause_copy_trading')) || (await this.cfg.paused('read_only_mode')); }

  /* ================= providers ================= */
  async createStrategy(actor: Actor, input: { tradingAccountId?: unknown; name?: unknown; description?: unknown; commissionPct?: unknown; minInvestment?: unknown }): Promise<Result<{ id: string }>> {
    if (!actor.emailVerified) return fail('verify');
    if (this.cfg.compliance && (await this.cfg.compliance.allowance(actor.userId)).withdraw !== 'ok') return fail('verify_full');
    const name = typeof input.name === 'string' ? input.name.normalize('NFC').trim().replace(/\s+/g, ' ') : '';
    const description = cleanText(input.description ?? '', 300) ?? '';
    const pct = typeof input.commissionPct === 'string' && /^\d{1,2}$/.test(input.commissionPct) ? Number(input.commissionPct) : NaN;
    if (!NAME.test(name) || !(pct >= 0 && pct <= SOCIAL_LIMITS.commissionMaxPct) || typeof input.tradingAccountId !== 'string') return fail('invalid');
    const acct = (await this.cfg.repo.eligibleAccounts(actor.userId)).find((a) => a.id === input.tradingAccountId);
    if (!acct) return fail('not_found');
    const min = parseAmount(input.minInvestment, acct.currency);
    const unit = acct.currency === 'JPY' ? 1n : 100n;
    if (min === null || min < BigInt(SOCIAL_LIMITS.minInvestmentMajor) * unit || min > BigInt(SOCIAL_LIMITS.maxMinInvestmentMajor) * unit) return fail('invalid');
    const r = await this.cfg.repo.createStrategy({ userId: actor.userId, tradingAccountId: acct.id, name, description, commissionBp: pct * 100, minInvestmentMinor: min });
    if (r === 'not_found' || r === 'exists') return fail(r === 'exists' ? 'exists' : 'not_found');
    if (r === 'name_taken') return fail('name_taken');
    return { ok: true, id: r };
  }

  async closeStrategy(actor: Actor, id: unknown): Promise<Result<object>> {
    if (typeof id !== 'string') return fail('not_found');
    const ok = await this.cfg.repo.closeStrategy(actor.userId, id).catch(() => false);
    if (!ok) return fail('not_found');
    await this.runEngine(); // investors get their money back now
    return { ok: true };
  }

  private async withStats(list: Strategy[]): Promise<StrategyView[]> {
    const from = new Date(this.now() - SOCIAL_LIMITS.statsDays * 86_400_000);
    const deals = await this.cfg.repo.strategyDeals(list.map((s) => s.id), from);
    return list.map((s) => { const stats = strategyStats(deals.get(s.id) ?? [], s.equityMinor); return { ...s, stats, trackRecord: hasTrackRecord(stats, this.now()) }; });
  }

  /**
   * Public list: active strategies WITH a track record (≥ 20 deals over ≥ 14 days), best 90-day return first.
   * New strategies are reachable by link but never ranked (stops fresh or cherry-picked accounts topping the list).
   */
  async listStrategies(): Promise<StrategyView[]> {
    const all = await this.withStats(await this.cfg.repo.strategies({ status: 'active' }));
    return all.filter((s) => s.trackRecord).sort((a, b) => b.stats.returnBp - a.stats.returnBp || a.stats.riskScore - b.stats.riskScore || a.id.localeCompare(b.id));
  }
  async strategy(id: unknown): Promise<StrategyView | null> {
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return null;
    const s = await this.cfg.repo.strategy(id);
    return s ? (await this.withStats([s]))[0]! : null;
  }
  async myStrategies(actor: Actor) {
    const list = await this.withStats(await this.cfg.repo.strategies({ ownerId: actor.userId }));
    return { strategies: list, fees: await this.cfg.repo.feesEarned(actor.userId), eligible: await this.cfg.repo.eligibleAccounts(actor.userId) };
  }
  /** Daily net result of a strategy over the window (for its chart). */
  async strategyDays(id: string) {
    const from = new Date(Math.floor(this.now() / 86_400_000) * 86_400_000 - (SOCIAL_LIMITS.statsDays - 1) * 86_400_000);
    const deals = (await this.cfg.repo.strategyDeals([id], from)).get(id) ?? [];
    const byDay = new Map<string, bigint>();
    for (const d of deals) { const k = d.closedAt.toISOString().slice(0, 10); byDay.set(k, (byDay.get(k) ?? 0n) + d.netMinor); }
    const out: { day: string; netMinor: bigint }[] = [];
    for (let t = from.getTime(); t <= this.now(); t += 86_400_000) { const k = new Date(t).toISOString().slice(0, 10); out.push({ day: k, netMinor: byDay.get(k) ?? 0n }); }
    return out;
  }

  /* ================= investors ================= */
  async startCopy(actor: Actor, input: { strategyId?: unknown; amount?: unknown; stopLoss?: unknown; idempotencyKey?: unknown }): Promise<Result<{ id: string }>> {
    if (!actor.emailVerified) return fail('verify');
    if (await this.isPaused()) return fail('paused');
    if (this.cfg.compliance && (await this.cfg.compliance.allowance(actor.userId)).transfer !== 'ok') return fail('verify');
    const s = await this.strategy(input.strategyId);
    if (!s || s.status !== 'active') return fail('not_found');
    if (s.userId === actor.userId) return fail('own');
    const amount = parseAmount(input.amount, s.currency);
    if (amount === null) return fail('invalid');
    if (amount < s.minInvestmentMinor) return fail('below_min');
    let stop: bigint | null = null;
    if (typeof input.stopLoss === 'string' && input.stopLoss.trim() !== '') {
      stop = parseAmount(input.stopLoss, s.currency);
      if (stop === null || stop >= amount) return fail('stop_loss');
    }
    const key = typeof input.idempotencyKey === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(input.idempotencyKey) ? input.idempotencyKey : null;
    if (!key) return fail('invalid');
    const walletId = await this.cfg.ledger.ensureWallet(actor.userId, s.currency);
    await this.cfg.ledger.ensureWallet(s.userId, s.currency); // the provider's fee lands here
    const r = await this.cfg.ledger.startCopy({ investmentId: randomUUID(), userId: actor.userId, strategyId: s.id, walletId, amountMinor: amount, stopLossMinor: stop, idempotencyKey: `copy:${actor.userId}:${key}` });
    if (typeof r === 'string') return fail(r);
    return { ok: true, id: r.id };
  }

  async stopCopy(actor: Actor, investmentId: unknown): Promise<Result<{ feeMinor: bigint; returnedMinor: bigint }>> {
    if (typeof investmentId !== 'string') return fail('not_found');
    const r = await this.cfg.ledger.stopCopy(investmentId, actor.userId, 'investor');
    return r === 'not_found' ? fail('not_found') : { ok: true, ...r };
  }

  myInvestments(actor: Actor) { return this.cfg.repo.investments(actor.userId); }
  async investment(actor: Actor, id: unknown) {
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return null;
    const inv = await this.cfg.repo.investment(id, actor.userId);
    if (!inv) return null;
    return { investment: inv, settlements: await this.cfg.repo.settlements(id), deals: await this.cfg.repo.copyDeals(id) };
  }

  /* ================= engine ================= */
  /**
   * One pass over every active investment: copy new deals (in order), stop on stop-loss / empty / closed strategy,
   * settle last week's fee. Safe to run in several processes at once: every step locks the investment row and is
   * written so that running it twice changes nothing.
   */
  async runEngine(): Promise<{ copied: number; stopped: number; settled: number; paused: boolean }> {
    const out = { copied: 0, stopped: 0, settled: 0, paused: false };
    if (await this.isPaused()) return { ...out, paused: true };
    const now = new Date(this.now());
    const thisWeek = weekStart(now);
    const houses = new Map<string, string>();
    for (const inv of await this.cfg.repo.activeInvestmentIds()) {
      if (inv.strategyStatus !== 'active') { if ((await this.cfg.ledger.stopCopy(inv.id, null, 'strategy_closed')) !== 'not_found') out.stopped++; continue; }
      if (!houses.has(inv.currency)) houses.set(inv.currency, await this.cfg.ledger.ensureCopyHouse(inv.currency));
      const house = houses.get(inv.currency)!;
      // Copies deals (closing order, optionally only those closed before `until`); true = the copy was stopped.
      const copy = async (until: Date | null): Promise<boolean> => {
        for (let i = 0; i < (this.cfg.maxPerRun ?? 1_000); i++) {
          const step = await this.cfg.ledger.copyNext(inv.id, house, until);
          if (!step) {
            // Nothing copied: either nothing is left, or the copy sits at its stop level (another engine copied the
            // deal that took it there and has not stopped it yet). Stop it here in that case — same result either way.
            const cur = await this.cfg.repo.investment(inv.id, null);
            const reason = !cur || cur.status !== 'active' ? null : cur.equityMinor === 0n ? 'empty' : cur.stopLossMinor !== null && cur.equityMinor <= cur.stopLossMinor ? 'stop_loss' : null;
            if (!reason) return !cur || cur.status !== 'active';
            if ((await this.cfg.ledger.stopCopy(inv.id, null, reason)) !== 'not_found') out.stopped++;
            return true;
          }
          out.copied++;
          const reason = step.equityAfter === 0n ? 'empty' : step.stopLossMinor !== null && step.equityAfter <= step.stopLossMinor ? 'stop_loss' : null;
          if (reason) { if ((await this.cfg.ledger.stopCopy(inv.id, null, reason)) !== 'not_found') out.stopped++; return true; }
        }
        return false;
      };
      // Every finished week since the copy started, in order: first copy that week's deals, then charge that week's fee.
      // So a week's fee is always worked out on exactly the deals closed in it, however many engines run at once.
      let stopped = false;
      for (let b = new Date(weekStart(inv.startedAt).getTime() + 7 * 86_400_000); b <= thisWeek && !stopped; b = new Date(b.getTime() + 7 * 86_400_000)) {
        const key = isoWeek(new Date(b.getTime() - 86_400_000));
        if (await this.cfg.repo.settled(inv.id, key)) continue;
        stopped = await copy(b);
        if (!stopped && typeof (await this.cfg.ledger.settleCopy(inv.id, key)) === 'object') out.settled++;
      }
      if (!stopped) await copy(null);
    }
    return out;
  }
}
