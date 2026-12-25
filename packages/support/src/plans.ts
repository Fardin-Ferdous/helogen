/**
 * Partner plans (Step 19): a admin-approved settings section ('partner_plans'). The database checks every rule again and
 * works out each deal's commission itself (partner_deal_amount), so the app cannot pay a different amount.
 *  - per_lot: USD per 1.00 lot (0-20). revenue_share / spread_share: percent of what the broker earned (0-50 %).
 *  - Rates per symbol and account type, one per line: "SYMBOL TYPE RATE" (* = all), e.g. "XAUUSD * 8".
 *  - CPA: a fixed USD amount once per client who is fully verified and deposited at least the minimum (0 = none).
 *  - A plan keeps its kind; make a new plan to change it.
 */
import type { Query } from '@helogen/identity';

export const PLAN_KINDS = ['per_lot', 'revenue_share', 'spread_share'] as const;
export type PlanKind = (typeof PLAN_KINDS)[number];
export const PLAN_KIND_NAMES: Record<PlanKind, string> = { per_lot: 'USD per lot', revenue_share: 'Share of broker income', spread_share: 'Share of spread' };

const money = (s: string, max: bigint): bigint | null => {
  const t = s.trim();
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(t)) return null;
  const [w, f = ''] = t.split('.');
  const v = BigInt(w!) * 100n + BigInt(f.padEnd(2, '0'));
  return v > max ? null : v;
};
/** per_lot: USD (2 decimals) → cents; shares: percent (2 decimals) → basis points. */
const rateOf = (s: string, kind: PlanKind): number | null => {
  const v = money(s, kind === 'per_lot' ? 2000n : 5000n);
  return v === null ? null : Number(v);
};
export const rateText = (rate: number, kind: PlanKind) => (kind === 'per_lot' ? `${(rate / 100).toFixed(2)} USD per lot` : `${(rate / 100).toFixed(2).replace(/\.?0+$/, '')} %`);

export function parseRates(text: string, kind: PlanKind): { symbol: string; type: string; rate: number }[] | string {
  const out: { symbol: string; type: string; rate: number }[] = [];
  const seen = new Set<string>();
  const lines = text.replace(/\r\n/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length > 200) return 'At most 200 rate lines.';
  for (const [i, line] of lines.entries()) {
    const parts = line.split(/\s+/);
    if (parts.length !== 3) return `Line ${i + 1}: write SYMBOL TYPE RATE, like "XAUUSD * 8".`;
    const [symbol, type, r] = parts as [string, string, string];
    if (!/^([A-Z0-9]{3,12}|\*)$/.test(symbol)) return `Line ${i + 1}: the symbol is not valid.`;
    if (!/^([a-z0-9_-]{1,30}|\*)$/.test(type)) return `Line ${i + 1}: the account type is not valid.`;
    const rate = rateOf(r, kind);
    if (rate === null) return `Line ${i + 1}: the rate must be ${kind === 'per_lot' ? '0 to 20 USD' : '0 to 50 %'}.`;
    if (seen.has(`${symbol}:${type}`)) return `Line ${i + 1}: ${symbol} ${type} is there twice.`;
    seen.add(`${symbol}:${type}`);
    out.push({ symbol, type, rate });
  }
  return out;
}
export const ratesText = (rates: { symbol: string; type: string; rate: number }[]) => rates.map((r) => `${r.symbol} ${r.type} ${(r.rate / 100).toFixed(2)}`).join('\n');

export function partnerPlanSections(q: Query) {
  return {
    partner_plans: {
      async clean(raw: Record<string, unknown>) {
        const code = String(raw.code ?? '').trim();
        if (!/^[a-z][a-z0-9-]{1,30}$/.test(code)) return 'The code is 2 to 31 small letters, numbers or -, starting with a letter.';
        const name = String(raw.name ?? '').trim().replace(/\s+/g, ' ');
        if (name.length < 2 || name.length > 60 || /[<>\p{Cc}]/u.test(name)) return 'Write a name of 2 to 60 characters.';
        const kind = String(raw.kind ?? '') as PlanKind;
        if (!PLAN_KINDS.includes(kind)) return 'Choose how the partner is paid.';
        const before = (await q(`SELECT kind, name, base_rate, rates, cpa_minor, cpa_min_deposit_minor FROM partner_plans WHERE code = $1`, [code]))[0];
        if (before && before.kind !== kind) return 'A plan keeps its kind. Make a new plan instead.';
        const base = rateOf(String(raw.rate ?? ''), kind);
        if (base === null) return kind === 'per_lot' ? 'Write the rate as 0 to 20 USD per lot.' : 'Write the share as 0 to 50 %.';
        const rates = parseRates(String(raw.rates ?? ''), kind);
        if (typeof rates === 'string') return rates;
        const cpa = money(String(raw.cpa ?? '0'), 100000n);
        if (cpa === null) return 'Write the CPA as 0 to 1,000 USD.';
        const minDep = money(String(raw.cpaMinDeposit ?? '100'), 100000000n);
        if (minDep === null) return 'Write the CPA minimum deposit in USD.';
        const row = { code, name, kind, base_rate: base, rates, cpa_minor: cpa.toString(), cpa_min_deposit_minor: minDep.toString() };
        if (before) {
          const same = before.name === name && Number(before.base_rate) === base && ratesText((typeof before.rates === 'string' ? JSON.parse(before.rates) : before.rates) as { symbol: string; type: string; rate: number }[]) === ratesText(rates)
            && String(before.cpa_minor) === row.cpa_minor && String(before.cpa_min_deposit_minor) === row.cpa_min_deposit_minor;
          if (same) return 'Nothing changed.';
        }
        const cpaText = cpa > 0n ? `, CPA ${(Number(cpa) / 100).toFixed(2)} USD after ${(Number(minDep) / 100).toFixed(2)} USD deposited` : '';
        return { rows: [row as Record<string, unknown>], summary: `${before ? 'Change' : 'New'} partner plan "${name}" (${code}): ${rateText(base, kind)}${rates.length ? `, ${rates.length} special rates` : ''}${cpaText}` };
      },
      async apply(rows: Record<string, unknown>[], requestId: string) {
        const r = rows[0]!;
        const v = [r.code, r.name, r.kind, r.base_rate, JSON.stringify(r.rates), r.cpa_minor, r.cpa_min_deposit_minor, requestId];
        const upd = await q(`UPDATE partner_plans SET name = $2, kind = $3, base_rate = $4, rates = $5::jsonb, cpa_minor = $6, cpa_min_deposit_minor = $7, request_id = $8 WHERE code = $1 RETURNING code`, v);
        if (!upd.length) await q(`INSERT INTO partner_plans (code, name, kind, base_rate, rates, cpa_minor, cpa_min_deposit_minor, request_id) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)`, v);
        return { plan: r.code };
      },
    },
  };
}
