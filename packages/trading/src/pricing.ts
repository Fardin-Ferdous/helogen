/**
 * Pricing groups and per-client pricing (platform brief Step 2).
 *
 * The price terms of one trade on one symbol come from, highest first:
 *   1. the customer's own value (client_pricing.spread_percent / commission_per_lot_minor, all symbols);
 *   2. the customer's pricing group: the rule for that symbol, then the group's "*" rule;
 *   3. the account type (spread % and commission per lot).
 * Spread is a percent of the market spread (100 = as quoted, 0 = raw). Commission is per lot per side, in minor units of
 * the account currency, and is fixed on the trade when it opens.
 */
import type { Query } from '@helogen/identity';

export interface Terms { spreadPercent?: number | null; commissionPerLotMinor?: number | null }
/** What a trading account carries besides its type's own terms. */
export interface PriceTerms { client?: Terms; group?: Record<string, Terms> }

/** Resolved terms for a symbol (see the priority above). */
export function termsFor(a: { spreadPercent?: number; commissionPerLotMinor?: number; pricing?: PriceTerms }, symbol: string): { spreadPercent: number; commissionPerLotMinor: number } {
  const c = a.pricing?.client, g = a.pricing?.group;
  const pick = (k: keyof Terms, base: number) => c?.[k] ?? g?.[symbol]?.[k] ?? g?.['*']?.[k] ?? base;
  return { spreadPercent: pick('spreadPercent', a.spreadPercent ?? 100), commissionPerLotMinor: pick('commissionPerLotMinor', a.commissionPerLotMinor ?? 0) };
}

/* ------------------------------------------------------------------ */
/* Rows and cleaning staff input                                        */
/* ------------------------------------------------------------------ */

export interface RuleRow { symbol: string; spread_percent: number | null; commission_per_lot_minor: number | null }
export interface GroupRow { code: string; name: string; rules: RuleRow[]; enabled: boolean }
export interface ClientRow { user_id: string; group_code: string | null; spread_percent: number | null; commission_per_lot_minor: number | null; note: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** "3.50" → 350; "" or "-" → null (= not set); anything else → 'bad'. */
function minorOrNull(v: string): number | null | 'bad' {
  const s = v.trim();
  if (s === '' || s === '-') return null;
  const m = /^(\d{1,4})(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return 'bad';
  const n = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0');
  return n <= 100000 ? n : 'bad';
}
function percentOrNull(v: string): number | null | 'bad' {
  const s = v.trim();
  if (s === '' || s === '-') return null;
  return /^\d{1,3}$/.test(s) && Number(s) <= 500 ? Number(s) : 'bad';
}

/**
 * Rules as staff type them, one per line: SYMBOL SPREAD% COMMISSION, with "-" for "not set".
 *   *       100  -
 *   EURUSD   80  3.00
 */
export function parseRules(text: string): RuleRow[] | string {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  if (!lines.length) return 'Add at least one rule, like: * 100 -';
  if (lines.length > 150) return 'At most 150 rules in one group.';
  const out: RuleRow[] = [];
  const seen = new Set<string>();
  for (const [i, line] of lines.entries()) {
    const parts = line.split(/[\s,;]+/);
    if (parts.length !== 3) return `Line ${i + 1}: write SYMBOL SPREAD% COMMISSION, like EURUSD 80 3.00 (use - for not set).`;
    const symbol = parts[0]!.toUpperCase();
    if (!/^([A-Z0-9]{3,12}|\*)$/.test(symbol)) return `Line ${i + 1}: "${parts[0]!.slice(0, 15)}" is not a symbol.`;
    if (seen.has(symbol)) return `Line ${i + 1}: ${symbol} is listed twice.`;
    seen.add(symbol);
    const sp = percentOrNull(parts[1]!), cm = minorOrNull(parts[2]!);
    if (sp === 'bad') return `Line ${i + 1}: spread must be a whole percent from 0 to 500, or -.`;
    if (cm === 'bad') return `Line ${i + 1}: commission must be an amount from 0 to 1000.00, or -.`;
    if (sp === null && cm === null) return `Line ${i + 1}: set a spread or a commission (both are -).`;
    out.push({ symbol, spread_percent: sp, commission_per_lot_minor: cm });
  }
  return out.sort((a, b) => (a.symbol === '*' ? -1 : b.symbol === '*' ? 1 : a.symbol.localeCompare(b.symbol)));
}
export const rulesText = (rules: readonly RuleRow[]) =>
  rules.map((r) => `${r.symbol} ${r.spread_percent ?? '-'} ${r.commission_per_lot_minor === null ? '-' : (r.commission_per_lot_minor / 100).toFixed(2)}`).join('\n');

export function cleanGroup(raw: Record<string, unknown>, existing: GroupRow | undefined, isNew: boolean): GroupRow | string {
  const code = String(raw.code ?? '').trim().toLowerCase();
  if (!/^[a-z][a-z0-9-]{1,30}$/.test(code)) return 'The code must be 2 to 31 small letters, digits or dashes, starting with a letter.';
  if (isNew && existing) return 'A group with this code already exists.';
  if (!isNew && !existing) return 'This group does not exist.';
  const name = String(raw.name ?? '').trim();
  if (name.length < 2 || name.length > 60) return 'Write a name of 2 to 60 characters.';
  const rules = parseRules(String(raw.rules ?? ''));
  if (typeof rules === 'string') return rules;
  return { code, name, rules, enabled: raw.enabled === true || raw.enabled === 'on' || raw.enabled === 'true' };
}

export function cleanClient(raw: Record<string, unknown>, groups: readonly GroupRow[]): ClientRow | string {
  const userId = String(raw.userId ?? '').trim().toLowerCase();
  if (!UUID.test(userId)) return 'Paste the customer ID (from the Customers page).';
  const g = String(raw.group ?? '').trim();
  const group = g === '' ? null : groups.find((x) => x.code === g);
  if (group === undefined) return 'Pick a group from the list, or none.';
  if (group && !group.enabled) return 'This group is off. Turn it on first or pick another.';
  const sp = percentOrNull(String(raw.spreadPercent ?? '')), cm = minorOrNull(String(raw.commission ?? ''));
  if (sp === 'bad') return 'Spread must be a whole percent from 0 to 500, or empty.';
  if (cm === 'bad') return 'Commission must be an amount from 0 to 1000.00, or empty.';
  const note = String(raw.note ?? '').trim();
  if (note.length > 200) return 'Keep the note under 200 characters.';
  return { user_id: userId, group_code: group ? group.code : null, spread_percent: sp, commission_per_lot_minor: cm, note };
}

/* ------------------------------------------------------------------ */
/* Loading and saving                                                   */
/* ------------------------------------------------------------------ */

const toGroup = (r: Record<string, unknown>): GroupRow => ({ code: String(r.code), name: String(r.name), rules: r.rules as RuleRow[], enabled: Boolean(r.enabled) });
const toClient = (r: Record<string, unknown>): ClientRow => ({
  user_id: String(r.user_id), group_code: (r.group_code as string | null) ?? null, spread_percent: r.spread_percent === null ? null : Number(r.spread_percent),
  commission_per_lot_minor: r.commission_per_lot_minor === null ? null : Number(r.commission_per_lot_minor), note: String(r.note ?? ''),
});
const ruleMap = (rules: readonly RuleRow[]): Record<string, Terms> =>
  Object.fromEntries(rules.map((r) => [r.symbol, { spreadPercent: r.spread_percent, commissionPerLotMinor: r.commission_per_lot_minor }]));

/** Groups (small, cached) and each customer's own row (cached per customer for a short time). */
export class PricingBook {
  private groups: GroupRow[] = [];
  private loadedAt = 0;
  private readonly clients = new Map<string, { row: ClientRow | null; at: number }>();

  constructor(private readonly query?: Query, private readonly ttlMs = 15_000, private readonly now: () => number = Date.now) {}

  async allGroups(force = false): Promise<GroupRow[]> {
    if (this.query && (force || this.now() - this.loadedAt > this.ttlMs)) {
      this.groups = (await this.query(`SELECT code, name, rules, enabled FROM pricing_groups ORDER BY code`, [])).map(toGroup);
      this.loadedAt = this.now();
    }
    return this.groups;
  }
  async client(userId: string, force = false): Promise<ClientRow | null> {
    if (!this.query || !UUID.test(userId)) return null;
    const hit = this.clients.get(userId);
    if (!force && hit && this.now() - hit.at <= this.ttlMs) return hit.row;
    const r = (await this.query(`SELECT user_id, group_code, spread_percent, commission_per_lot_minor, note FROM client_pricing WHERE user_id = $1`, [userId]))[0];
    const row = r ? toClient(r) : null;
    if (this.clients.size > 20_000) this.clients.clear();
    this.clients.set(userId, { row, at: this.now() });
    return row;
  }
  async clientList(limit = 200): Promise<(ClientRow & { email: string })[]> {
    if (!this.query) return [];
    return (await this.query(`SELECT c.user_id, c.group_code, c.spread_percent, c.commission_per_lot_minor, c.note, u.email FROM client_pricing c JOIN users u ON u.id = c.user_id
      ORDER BY c.updated_at DESC LIMIT $1`, [limit])).map((r) => ({ ...toClient(r), email: String(r.email) }));
  }

  /** What a customer's accounts carry on top of their type (empty = type only). A switched-off group is ignored. */
  async termsOf(userId: string): Promise<PriceTerms> {
    const c = await this.client(userId);
    if (!c) return {};
    const g = c.group_code ? (await this.allGroups()).find((x) => x.code === c.group_code && x.enabled) : undefined;
    const client = c.spread_percent !== null || c.commission_per_lot_minor !== null ? { spreadPercent: c.spread_percent, commissionPerLotMinor: c.commission_per_lot_minor } : undefined;
    return { ...(client ? { client } : {}), ...(g ? { group: ruleMap(g.rules) } : {}) };
  }

  async saveGroup(g: GroupRow, requestId: string): Promise<void> {
    if (!this.query) throw new Error('pricing groups need the database');
    const upd = await this.query(`UPDATE pricing_groups SET name = $2, rules = $3::jsonb, enabled = $4, request_id = $5 WHERE code = $1 RETURNING code`, [g.code, g.name, JSON.stringify(g.rules), g.enabled, requestId]);
    if (!upd.length) await this.query(`INSERT INTO pricing_groups (code, name, rules, enabled, request_id) VALUES ($1, $2, $3::jsonb, $4, $5)`, [g.code, g.name, JSON.stringify(g.rules), g.enabled, requestId]);
    this.loadedAt = 0;
  }
  async saveClient(c: ClientRow, requestId: string): Promise<void> {
    if (!this.query) throw new Error('client pricing needs the database');
    const vals = [c.user_id, c.group_code, c.spread_percent, c.commission_per_lot_minor, c.note, requestId];
    const upd = await this.query(`UPDATE client_pricing SET group_code = $2, spread_percent = $3, commission_per_lot_minor = $4, note = $5, request_id = $6 WHERE user_id = $1 RETURNING user_id`, vals);
    if (!upd.length) await this.query(`INSERT INTO client_pricing (user_id, group_code, spread_percent, commission_per_lot_minor, note, request_id) VALUES ($1, $2, $3, $4, $5, $6)`, vals);
    this.clients.delete(c.user_id);
  }
  async customerExists(userId: string): Promise<string | null> {
    if (!this.query) return null;
    return ((await this.query(`SELECT email FROM users WHERE id = $1`, [userId]))[0]?.email as string | undefined) ?? null;
  }
}

/* ------------------------------------------------------------------ */
/* Admin-approved settings sections "pricing_groups" and "client_pricing"  */
/* ------------------------------------------------------------------ */

const show = (v: number | null, money = false) => (v === null ? 'not set' : money ? (v / 100).toFixed(2) : `${v}%`);

export function pricingSections(book: PricingBook) {
  return {
    pricing_groups: {
      async clean(raw: Record<string, unknown>) {
        const groups = await book.allGroups(true);
        const existing = groups.find((g) => g.code === String(raw.code ?? '').trim().toLowerCase());
        const g = cleanGroup(raw, existing, raw.isNew === true);
        if (typeof g === 'string') return g;
        if (existing && JSON.stringify(existing) === JSON.stringify(g)) return 'Nothing changed.';
        const what = existing
          ? `${existing.enabled !== g.enabled ? (g.enabled ? 'turn ON; ' : 'turn OFF; ') : ''}rules: ${rulesText(g.rules).replace(/\n/g, ' | ')}`
          : `new, rules: ${rulesText(g.rules).replace(/\n/g, ' | ')}`;
        return { rows: [g as unknown as Record<string, unknown>], summary: `Pricing group "${g.name}" (${g.code}): ${what}` };
      },
      async apply(rows: Record<string, unknown>[], requestId: string) {
        const g = rows[0] as unknown as GroupRow;
        await book.saveGroup(g, requestId);
        return { pricingGroup: g.code };
      },
    },
    client_pricing: {
      async clean(raw: Record<string, unknown>) {
        const c = cleanClient(raw, await book.allGroups(true));
        if (typeof c === 'string') return c;
        const email = await book.customerExists(c.user_id);
        if (!email) return 'No customer has this ID.';
        const before = await book.client(c.user_id, true);
        if (!before && c.group_code === null && c.spread_percent === null && c.commission_per_lot_minor === null) return 'Nothing to set: pick a group, a spread or a commission.';
        if (before && JSON.stringify(before) === JSON.stringify(c)) return 'Nothing changed.';
        const masked = email.replace(/^(.).*(@.*)$/, '$1***$2');
        return {
          rows: [c as unknown as Record<string, unknown>],
          summary: `Pricing for customer ${masked} (${c.user_id.slice(0, 8)}…): group ${c.group_code ?? 'none'}, own spread ${show(c.spread_percent)}, own commission ${show(c.commission_per_lot_minor, true)}`,
        };
      },
      async apply(rows: Record<string, unknown>[], requestId: string) {
        const c = rows[0] as unknown as ClientRow;
        await book.saveClient(c, requestId);
        return { clientPricing: c.user_id };
      },
    },
  };
}
