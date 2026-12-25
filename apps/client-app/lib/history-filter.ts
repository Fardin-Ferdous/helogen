// Transaction history filters from the address bar (owner's screenshots, 2026-12-13): a date pill (last 3 / 7 / 30
// days, last 3 months, or a custom range), a transaction type, a status group and an account. Only known values pass
// through; everything else falls back to the default. Pure and tested; the money service checks ownership again.
import type { HistoryFilter } from '@helogen/money';

export type Search = { period?: string; from?: string; to?: string; kind?: string; state?: string; account?: string; type?: string; status?: string };

export const PERIODS = ['3d', '7d', '30d', '3m'] as const;
export type Period = (typeof PERIODS)[number] | 'custom';
export const KINDS = ['deposit', 'withdrawal', 'transfer', 'refund', 'reward', 'invite', 'rebate', 'investment', 'perf_fee', 'agent', 'short'] as const;
export type Kind = (typeof KINDS)[number];
export const STATES = ['processing', 'done', 'rejected'] as const;
export type State = (typeof STATES)[number];

/** Raw statuses per group. Processing is everything that is neither done nor rejected (pending, requested, sent…). */
export const DONE = ['confirmed', 'completed', 'copy_start', 'copy_stop', 'copy_fee', 'referral_reward', 'partner_commission'];
export const REJECTED = ['failed', 'rejected', 'cancelled'];

const KIND_MAP: Record<Kind, Pick<HistoryFilter, 'type' | 'statusIn' | 'none'>> = {
  deposit: { type: 'deposit' }, withdrawal: { type: 'withdrawal' }, transfer: { type: 'transfer' },
  reward: { type: 'reward' }, invite: { type: 'reward', statusIn: ['referral_reward'] }, agent: { type: 'reward', statusIn: ['partner_commission'] },
  investment: { type: 'copy', statusIn: ['copy_start', 'copy_stop'] }, perf_fee: { type: 'copy', statusIn: ['copy_fee'] },
  // No records of these kinds exist yet: the list is honestly empty rather than showing something else.
  refund: { none: true }, rebate: { none: true }, short: { none: true },
};

const DAY_MS = 86_400_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function day(v: unknown): number | null {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const t = Date.parse(`${v}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v ? t : null;
}

export interface Parsed { period: Period; from: string | null; to: string | null; kind: Kind | null; state: State | null; account: string | null }

/** The filters as shown on screen. A custom range needs two good days, start ≤ end, not after today; else 7 days. */
export function readSearch(s: Search, now = Date.now()): Parsed {
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  const a = day(s.from), b = day(s.to);
  const custom = s.period === 'custom' && a !== null && b !== null && a <= b && b <= today && a >= Date.UTC(2000, 0, 1);
  const period: Period = custom ? 'custom' : (PERIODS as readonly string[]).includes(s.period ?? '') ? (s.period as Period) : '7d';
  return {
    period, from: custom ? s.from! : null, to: custom ? s.to! : null,
    kind: (KINDS as readonly string[]).includes(s.kind ?? '') ? (s.kind as Kind) : null,
    state: (STATES as readonly string[]).includes(s.state ?? '') ? (s.state as State) : null,
    account: s.account && UUID.test(s.account) ? s.account.toLowerCase() : null,
  };
}

/** The money-service filter for the parsed screen filters: [from, to) in whole UTC days. */
export function toFilter(p: Parsed, now = Date.now()): HistoryFilter {
  const end = Math.floor(now / DAY_MS) * DAY_MS + DAY_MS;
  const span = { '3d': 3, '7d': 7, '30d': 30, '3m': 91 } as const;
  const from = p.period === 'custom' ? day(p.from)! : end - span[p.period] * DAY_MS;
  const to = p.period === 'custom' ? day(p.to)! + DAY_MS : end;
  const k = p.kind ? KIND_MAP[p.kind] : {};
  const f: HistoryFilter = { ...k, from: new Date(from), to: new Date(to), limit: 200 };
  if (p.account) f.accountId = p.account;
  if (p.state === 'done') f.statusIn = f.statusIn ? f.statusIn.filter((x) => DONE.includes(x)) : DONE;
  if (p.state === 'rejected') f.statusIn = f.statusIn ? f.statusIn.filter((x) => REJECTED.includes(x)) : REJECTED;
  if (p.state === 'processing') f.statusNotIn = [...DONE, ...REJECTED];
  if (f.statusIn && !f.statusIn.length) f.none = true;
  return f;
}

/** Kept for the CSV link and older addresses. */
export function parseFilter(s: Search, now = Date.now()): HistoryFilter { return toFilter(readSearch(s, now), now); }

/** Which group a raw status belongs to. */
export const groupOf = (status: string): State => (DONE.includes(status) ? 'done' : REJECTED.includes(status) ? 'rejected' : 'processing');
