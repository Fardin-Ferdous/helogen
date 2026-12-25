/**
 * The copy-trading maths, in plain bigint code. The database does the same sums inside its statements
 * (packages/money/src/repo.ts); the tests run both and require them to agree to the cent.
 *
 *  copied volume = floor(deal volume × investor equity ÷ strategy equity)        (max 100,000 = 1,000 lots)
 *  copied result = deal net × copied volume ÷ deal volume, cut toward zero; never below −equity
 *  fee           = floor((equity − high-water mark) × rate ÷ 10,000) when equity > HWM; HWM := equity − fee
 */
export const MAX_COPY_CENTILOTS = 100_000n;

export function copyVolume(dealVolume: bigint, investorEquity: bigint, strategyEquity: bigint): bigint {
  if (strategyEquity <= 0n || investorEquity <= 0n) return 0n;
  const v = (dealVolume * investorEquity) / strategyEquity; // both positive: bigint division = floor
  return v > MAX_COPY_CENTILOTS ? MAX_COPY_CENTILOTS : v;
}

export function copyResult(dealNet: bigint, dealVolume: bigint, copiedVolume: bigint, investorEquity: bigint): bigint {
  if (copiedVolume === 0n) return 0n;
  const r = (dealNet * copiedVolume) / dealVolume; // bigint division cuts toward zero, like trunc() in SQL
  return r < -investorEquity ? -investorEquity : r;
}

export function fee(equity: bigint, hwm: bigint, commissionBp: bigint): { fee: bigint; hwmAfter: bigint } {
  if (equity <= hwm) return { fee: 0n, hwmAfter: hwm };
  const f = ((equity - hwm) * commissionBp) / 10_000n;
  const after = equity - f;
  return { fee: f, hwmAfter: after > hwm ? after : hwm };
}

/** ISO week key ("2026-W49") of a date, used as the commission period. */
export function isoWeek(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = (t.getUTCDay() + 6) % 7; // Monday = 0
  t.setUTCDate(t.getUTCDate() - day + 3); // Thursday of this week decides the year
  const year = t.getUTCFullYear();
  const firstThu = new Date(Date.UTC(year, 0, 4));
  const week = 1 + Math.round(((t.getTime() - firstThu.getTime()) / 86_400_000 - 3 + ((firstThu.getUTCDay() + 6) % 7)) / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}
/** Start (Monday 00:00 UTC) of the week containing `d`. */
export function weekStart(d: Date): Date {
  const t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return new Date(t - ((new Date(t).getUTCDay() + 6) % 7) * 86_400_000);
}

/* ---------------- strategy statistics (public page) ---------------- */
export interface StrategyStats {
  deals: number; wins: number; netMinor: bigint; returnBp: number; maxDrawdownBp: number; riskScore: number; firstDealAt: Date | null;
}

/**
 * From the strategy's closed deals in the window (oldest first) and its equity now.
 * Equity at the start of the window = equity now − net result in the window. Drawdown is the biggest fall from a
 * peak of that equity line. Risk score 1–10: 1 for a drawdown under 5 %, +1 for every further 5 %, 10 at 45 % or more.
 */
export function strategyStats(deals: readonly { netMinor: bigint; closedAt: Date }[], equityNow: bigint): StrategyStats {
  const net = deals.reduce((a, d) => a + d.netMinor, 0n);
  const start = equityNow - net;
  let eq = start, peak = start, maxDd = 0n, wins = 0;
  for (const d of deals) {
    eq += d.netMinor;
    if (d.netMinor > 0n) wins++;
    if (eq > peak) peak = eq;
    if (peak > 0n) { const dd = ((peak - (eq > 0n ? eq : 0n)) * 10_000n) / peak; if (dd > maxDd) maxDd = dd; }
  }
  const ddBp = Number(maxDd);
  return {
    deals: deals.length, wins, netMinor: net,
    returnBp: start > 0n ? Number((net * 10_000n) / start) : 0,
    maxDrawdownBp: ddBp,
    riskScore: Math.min(10, Math.max(1, Math.floor(ddBp / 500) + 1)),
    firstDealAt: deals[0]?.closedAt ?? null,
  };
}

/** Track-record rule for the public list (stops brand-new or cherry-picked strategies ranking at the top). */
export const TRACK_RECORD = { minDeals: 20, minDays: 14 } as const;
export function hasTrackRecord(s: Pick<StrategyStats, 'deals' | 'firstDealAt'>, now: number): boolean {
  return s.deals >= TRACK_RECORD.minDeals && s.firstDealAt !== null && now - s.firstDealAt.getTime() >= TRACK_RECORD.minDays * 86_400_000;
}
