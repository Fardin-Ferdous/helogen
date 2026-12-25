/**
 * Withdrawal fees (Step 13). The database works the fee out (withdrawal_fee_for, 0037) when a withdrawal is written;
 * this module gives the Admin CMS its admin-approved settings section "withdrawal_fees" and the list of rules.
 */
import type { Query } from '@helogen/identity';

export const FEE_CHANNELS = ['default', 'bank', 'card', 'bkash', 'nagad', 'crypto'] as const;
export type FeeChannel = (typeof FEE_CHANNELS)[number];
export const FEE_CHANNEL_NAMES: Record<FeeChannel, string> = { default: 'Every method', bank: 'Bank transfer', card: 'Card', bkash: 'bKash', nagad: 'Nagad', crypto: 'Crypto' };
export const FEE_CURRENCIES = ['USD', 'EUR', 'GBP', 'AED', 'INR', 'JPY', 'BDT'] as const;

export interface FeeRule { scope: string; channel: FeeChannel; currency: string; fixedMinor: bigint; percentBp: number; maxMinor: bigint | null; updatedAt: Date }

export const FEE_INPUT_MESSAGES = {
  scope: 'Choose a method and a currency.',
  fixed: 'Enter a fixed fee like 2 or 2.50 (0 for none).',
  percent: 'Enter a percent from 0 to 10, like 1.5.',
  max: 'Enter the most a fee can be, or leave empty.',
  same: 'Nothing changed.',
} as const;

const digits = (currency: string) => (currency === 'JPY' ? 0 : 2);
/** "2.50" → 250 (2 decimals) ; "" → null when allowed; anything else → undefined. */
function minorField(raw: unknown, currency: string, emptyIs: bigint | null): bigint | null | undefined {
  const s = String(raw ?? '').trim();
  if (s === '') return emptyIs;
  const d = digits(currency);
  if (!(d ? /^\d{1,6}(\.\d{1,2})?$/ : /^\d{1,8}$/).test(s)) return undefined;
  const [w, f = ''] = s.split('.');
  return BigInt(w!) * 10n ** BigInt(d) + (d ? BigInt((f + '00').slice(0, 2)) : 0n);
}
/** "1.5" (percent) → 150 basis points, at most 10 %. */
function percentField(raw: unknown): number | undefined {
  const s = String(raw ?? '').trim() || '0';
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(s)) return undefined;
  const [w, f = ''] = s.split('.');
  const bp = Number(w) * 100 + Number((f + '00').slice(0, 2));
  return bp <= 1000 ? bp : undefined;
}
export function minorText(v: bigint, currency: string): string {
  const d = digits(currency);
  if (!d) return `${v} ${currency}`;
  return `${(v / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${(v % 100n).toString().padStart(2, '0')} ${currency}`;
}
export function feeText(r: { fixedMinor: bigint; percentBp: number; maxMinor: bigint | null; currency: string }): string {
  if (r.fixedMinor === 0n && r.percentBp === 0) return 'no fee';
  const parts = [r.fixedMinor ? minorText(r.fixedMinor, r.currency) : '', r.percentBp ? `${r.percentBp / 100}%` : ''].filter(Boolean).join(' + ');
  return r.maxMinor === null ? parts : `${parts}, at most ${minorText(r.maxMinor, r.currency)}`;
}

export async function feeRules(q: Query): Promise<FeeRule[]> {
  const rows = await q(`SELECT scope, fixed_minor::text AS fixed, percent_bp, max_minor::text AS max, updated_at FROM withdrawal_fees ORDER BY split_part(scope, ':', 2), scope <> ('default:' || split_part(scope, ':', 2)), scope`, []);
  return rows.map((r) => {
    const [channel, currency] = String(r.scope).split(':') as [FeeChannel, string];
    return { scope: String(r.scope), channel, currency, fixedMinor: BigInt(String(r.fixed)), percentBp: Number(r.percent_bp), maxMinor: r.max === null || r.max === undefined ? null : BigInt(String(r.max)), updatedAt: new Date(String(r.updated_at)) };
  });
}

/** The admin-approved settings section, for settingsOps in the Admin CMS. */
export function withdrawalFeeSections(q: Query) {
  return {
    withdrawal_fees: {
      async clean(raw: Record<string, unknown>) {
        const channel = String(raw.channel ?? '') as FeeChannel, currency = String(raw.currency ?? '');
        if (!(FEE_CHANNELS as readonly string[]).includes(channel) || !(FEE_CURRENCIES as readonly string[]).includes(currency)) return FEE_INPUT_MESSAGES.scope;
        const fixed = minorField(raw.fixed, currency, 0n);
        if (fixed === undefined || fixed === null || fixed > 100_000_000n) return FEE_INPUT_MESSAGES.fixed;
        const bp = percentField(raw.percent);
        if (bp === undefined) return FEE_INPUT_MESSAGES.percent;
        const max = minorField(raw.max, currency, null);
        if (max === undefined || (max !== null && max > 100_000_000n)) return FEE_INPUT_MESSAGES.max;
        const scope = `${channel}:${currency}`;
        const before = (await feeRules(q)).find((r) => r.scope === scope);
        if (before && before.fixedMinor === fixed && before.percentBp === bp && before.maxMinor === max) return FEE_INPUT_MESSAGES.same;
        if (!before && fixed === 0n && bp === 0) return FEE_INPUT_MESSAGES.same;
        const row = { scope, fixed_minor: fixed.toString(), percent_bp: bp, max_minor: max === null ? null : max.toString() };
        const now = { fixedMinor: fixed, percentBp: bp, maxMinor: max, currency };
        return { rows: [row as Record<string, unknown>], summary: `Withdrawal fee, ${FEE_CHANNEL_NAMES[channel]} in ${currency}: ${before ? feeText(before) : 'as every method'} → ${feeText(now)}` };
      },
      async apply(rows: Record<string, unknown>[], requestId: string) {
        const r = rows[0]!;
        const v = [r.scope, r.fixed_minor, r.percent_bp, r.max_minor, requestId];
        const upd = await q(`UPDATE withdrawal_fees SET fixed_minor = $2, percent_bp = $3, max_minor = $4, request_id = $5 WHERE scope = $1 RETURNING scope`, v);
        if (!upd.length) await q(`INSERT INTO withdrawal_fees (scope, fixed_minor, percent_bp, max_minor, request_id) VALUES ($1, $2, $3, $4, $5)`, v);
        return { fee: r.scope };
      },
    },
  };
}
