/**
 * Withdrawal limits (Step 12). The database checks them when a withdrawal is written (0036, under a per-customer
 * lock); this module turns amounts into the USD cents the limits count, and gives the Admin CMS its two admin-approved
 * settings sections ("withdrawal_limits" per verification level and "client_withdrawal_limits" per customer) and a view.
 */
import type { Query } from '@helogen/identity';

export const KYC_LEVELS = ['none', 'basic', 'full'] as const;
export type KycLevel = (typeof KYC_LEVELS)[number];
export const LEVEL_NAMES: Record<KycLevel, string> = { none: 'Not verified', basic: 'Basic (no NID yet)', full: 'Fully verified (NID)' };

/** The limits a customer gets. null = no limit. Amounts are USD cents. */
export interface LimitValues { perTxUsdMinor: bigint | null; dailyUsdMinor: bigint | null; monthlyUsdMinor: bigint | null; dailyCount: number | null }
export interface ClientLimit extends LimitValues { userId: string; active: boolean; note: string; updatedAt: Date }

/** Amount in USD cents for the limits, rounded up (micro-USD per minor unit; 1 cent = 10,000). Same sum as the database. */
export function usdMinorFor(amountMinor: bigint, rateMicroUsd: bigint): bigint {
  return (amountMinor * rateMicroUsd + 9_999n) / 10_000n;
}

const MAX_USD_MINOR = 100_000_000_000n; // 1 billion USD: the database refuses more
const nb = (v: unknown) => (v === null || v === undefined ? null : BigInt(String(v)));
const nn = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const values = (r: Record<string, unknown>): LimitValues => ({ perTxUsdMinor: nb(r.per_tx_usd_minor), dailyUsdMinor: nb(r.daily_usd_minor), monthlyUsdMinor: nb(r.monthly_usd_minor), dailyCount: nn(r.daily_count) });

/** "10000" or "10,000.50" (USD) → cents; "" → null (no limit); anything else → undefined. */
function usdField(raw: unknown): bigint | null | undefined {
  const s = String(raw ?? '').trim().replace(/,/g, '');
  if (s === '') return null;
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(s)) return undefined;
  const [w, f = ''] = s.split('.');
  const v = BigInt(w!) * 100n + BigInt((f + '00').slice(0, 2));
  return v > MAX_USD_MINOR ? undefined : v;
}
function countField(raw: unknown): number | null | undefined {
  const s = String(raw ?? '').trim();
  if (s === '') return null;
  return /^\d{1,4}$/.test(s) && Number(s) <= 1000 ? Number(s) : undefined;
}

export const LIMIT_INPUT_MESSAGES = {
  amount: 'Enter USD amounts like 10000 or 10000.50, or leave empty for no limit.',
  count: 'Enter a number of withdrawals from 0 to 1000, or leave empty.',
  order: 'The daily limit cannot be above the 30-day limit.',
  level: 'Choose a verification level.',
  customer: 'No customer has this ID.',
  same: 'Nothing changed.',
  none: 'This customer has no own limits to switch off.',
} as const;

function cleanValues(raw: Record<string, unknown>): LimitValues | string {
  const perTx = usdField(raw.perTx), daily = usdField(raw.daily), monthly = usdField(raw.monthly), count = countField(raw.count);
  if (perTx === undefined || daily === undefined || monthly === undefined) return LIMIT_INPUT_MESSAGES.amount;
  if (count === undefined) return LIMIT_INPUT_MESSAGES.count;
  if (daily !== null && monthly !== null && daily > monthly) return LIMIT_INPUT_MESSAGES.order;
  return { perTxUsdMinor: perTx, dailyUsdMinor: daily, monthlyUsdMinor: monthly, dailyCount: count };
}

export function usdText(v: bigint | null): string {
  if (v === null) return 'no limit';
  return `${(v / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${v % 100n ? `.${(v % 100n).toString().padStart(2, '0')}` : ''} USD`;
}
export function limitText(v: LimitValues): string {
  return `at once ${usdText(v.perTxUsdMinor)}, a day ${usdText(v.dailyUsdMinor)}, 30 days ${usdText(v.monthlyUsdMinor)}, ${v.dailyCount === null ? 'any number' : v.dailyCount} a day`;
}
const same = (a: LimitValues, b: LimitValues) => a.perTxUsdMinor === b.perTxUsdMinor && a.dailyUsdMinor === b.dailyUsdMinor && a.monthlyUsdMinor === b.monthlyUsdMinor && a.dailyCount === b.dailyCount;
const str = (v: bigint | null) => (v === null ? null : v.toString());

export async function levelLimits(q: Query): Promise<Array<LimitValues & { level: KycLevel; updatedAt: Date }>> {
  const rows = await q(`SELECT kyc_level, per_tx_usd_minor, daily_usd_minor, monthly_usd_minor, daily_count, updated_at FROM withdrawal_limits`, []);
  return KYC_LEVELS.flatMap((l) => {
    const r = rows.find((x) => x.kyc_level === l);
    return r ? [{ level: l, ...values(r), updatedAt: new Date(String(r.updated_at)) }] : [];
  });
}
export async function clientLimits(q: Query, userId?: string): Promise<ClientLimit[]> {
  const rows = await q(`SELECT user_id, per_tx_usd_minor, daily_usd_minor, monthly_usd_minor, daily_count, active, note, updated_at FROM client_withdrawal_limits
                        WHERE $1::uuid IS NULL OR user_id = $1::uuid ORDER BY active DESC, updated_at DESC LIMIT 200`, [userId ?? null]);
  return rows.map((r) => ({ userId: String(r.user_id), ...values(r), active: Boolean(r.active), note: String(r.note ?? ''), updatedAt: new Date(String(r.updated_at)) }));
}

/** What a customer has used of their limits now (same windows and rules as the database check). */
export async function limitUse(q: Query, userId: string) {
  const r = (await q(
    `SELECT coalesce(sum(coalesce(usd_minor, amount_minor)) FILTER (WHERE created_at > now() - interval '24 hours'), 0)::text AS day,
            coalesce(sum(coalesce(usd_minor, amount_minor)), 0)::text AS month,
            count(*) FILTER (WHERE created_at > now() - interval '24 hours')::int AS n
     FROM withdrawals WHERE user_id = $1 AND status NOT IN ('rejected', 'cancelled') AND created_at > now() - interval '30 days'`, [userId]))[0]!;
  return { dayUsdMinor: BigInt(String(r.day)), monthUsdMinor: BigInt(String(r.month)), dayCount: Number(r.n) };
}

/** The two admin-approved settings sections, for settingsOps in the Admin CMS. */
export function withdrawalLimitSections(q: Query, customerExists: (id: string) => Promise<boolean>) {
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  return {
    withdrawal_limits: {
      async clean(raw: Record<string, unknown>) {
        const level = String(raw.level ?? '') as KycLevel;
        if (!(KYC_LEVELS as readonly string[]).includes(level)) return LIMIT_INPUT_MESSAGES.level;
        const v = cleanValues(raw);
        if (typeof v === 'string') return v;
        const before = (await levelLimits(q)).find((x) => x.level === level);
        if (before && same(before, v)) return LIMIT_INPUT_MESSAGES.same;
        const row = { kyc_level: level, per_tx_usd_minor: str(v.perTxUsdMinor), daily_usd_minor: str(v.dailyUsdMinor), monthly_usd_minor: str(v.monthlyUsdMinor), daily_count: v.dailyCount };
        return { rows: [row as Record<string, unknown>], summary: `Withdrawal limits, ${LEVEL_NAMES[level]}: ${before ? limitText(before) : 'none'} → ${limitText(v)}` };
      },
      async apply(rows: Record<string, unknown>[], requestId: string) {
        const r = rows[0]!;
        const done = await q(`UPDATE withdrawal_limits SET per_tx_usd_minor = $2, daily_usd_minor = $3, monthly_usd_minor = $4, daily_count = $5, request_id = $6 WHERE kyc_level = $1 RETURNING kyc_level`,
          [r.kyc_level, r.per_tx_usd_minor, r.daily_usd_minor, r.monthly_usd_minor, r.daily_count, requestId]);
        if (!done.length) throw new Error('unknown verification level');
        return { level: r.kyc_level };
      },
    },
    client_withdrawal_limits: {
      async clean(raw: Record<string, unknown>) {
        const userId = String(raw.userId ?? '').trim().toLowerCase();
        if (!UUID.test(userId) || !(await customerExists(userId))) return LIMIT_INPUT_MESSAGES.customer;
        const active = raw.active !== false && raw.active !== 'false';
        const v = cleanValues(raw);
        if (typeof v === 'string') return v;
        const note = String(raw.note ?? '').trim().slice(0, 200);
        const before = (await clientLimits(q, userId))[0];
        if (!before && !active) return LIMIT_INPUT_MESSAGES.none;
        if (before && before.active === active && before.note === note && same(before, v)) return LIMIT_INPUT_MESSAGES.same;
        const row = { user_id: userId, per_tx_usd_minor: str(v.perTxUsdMinor), daily_usd_minor: str(v.dailyUsdMinor), monthly_usd_minor: str(v.monthlyUsdMinor), daily_count: v.dailyCount, active, note };
        const was = before ? `${limitText(before)}${before.active ? '' : ' (off)'}` : 'level limits';
        return { rows: [row as Record<string, unknown>], summary: `Own withdrawal limits for customer ${userId.slice(0, 8)}: ${was} → ${active ? limitText(v) : 'off (level limits)'}${note ? ` (${note})` : ''}` };
      },
      async apply(rows: Record<string, unknown>[], requestId: string) {
        const r = rows[0]!;
        const v = [r.user_id, r.per_tx_usd_minor, r.daily_usd_minor, r.monthly_usd_minor, r.daily_count, r.active, r.note, requestId];
        const upd = await q(`UPDATE client_withdrawal_limits SET per_tx_usd_minor = $2, daily_usd_minor = $3, monthly_usd_minor = $4, daily_count = $5, active = $6, note = $7, request_id = $8
                             WHERE user_id = $1 RETURNING user_id`, v);
        if (!upd.length) await q(`INSERT INTO client_withdrawal_limits (user_id, per_tx_usd_minor, daily_usd_minor, monthly_usd_minor, daily_count, active, note, request_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, v);
        return { customer: r.user_id };
      },
    },
  };
}
