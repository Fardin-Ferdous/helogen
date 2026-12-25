/**
 * Account types live in the database (table account_types, platform brief Step 1). This catalog keeps a short-lived copy
 * so pages and the trade engine read them without a query each time, and turns staff edits into the exact database rows
 * a request an admin approved carries (the database refuses any row that differs from the approved one).
 *
 * Without a database (unit tests, the memory build) the catalog serves ACCOUNT_TYPES, the same values the migration seeds.
 */
import type { Query } from '@helogen/identity';
import { ACCOUNT_TYPES, PLATFORMS, typeAllows, validateTypes, type AccountKind, type AccountType, type Platform } from './types.ts';

/** One row of account_types, as the database stores it (snake_case, minor units). */
export interface AccountTypeRow {
  id: string; name: string; summary: string; best_for: string; grp: 'standard' | 'professional'; recommended: boolean;
  spread_from_pips: string; spread_percent: number; commission_per_lot_minor: number; commission_from: boolean;
  min_deposit_minor: number; leverage_options: number[]; max_leverage: number; margin_call_percent: number; stop_out_percent: number;
  platforms: Platform[]; currencies: string[]; cent: boolean; kinds: AccountKind[] | null; enabled: boolean; sort_order: number;
}
/** An account type plus its admin-only fields. */
export interface CatalogType extends AccountType { enabled: boolean; sortOrder: number }

export function rowToType(r: AccountTypeRow): CatalogType {
  return {
    id: r.id, name: r.name, summary: r.summary, bestFor: r.best_for, group: r.grp, recommended: r.recommended || undefined,
    spreadFromPips: r.spread_from_pips, spreadPercent: Number(r.spread_percent), commissionPerLotCents: Number(r.commission_per_lot_minor),
    commissionFrom: r.commission_from || undefined, minDepositCents: Number(r.min_deposit_minor),
    leverageOptions: r.leverage_options.map(Number), maxLeverage: Number(r.max_leverage), marginCallPercent: Number(r.margin_call_percent),
    stopOutPercent: Number(r.stop_out_percent), platforms: r.platforms.filter((p) => (PLATFORMS as readonly string[]).includes(p)), currencies: r.currencies, cent: r.cent || undefined,
    kinds: r.kinds ?? undefined, enabled: r.enabled, sortOrder: Number(r.sort_order),
  };
}

export function typeToRow(t: AccountType & { enabled?: boolean; sortOrder?: number }): AccountTypeRow {
  return {
    id: t.id, name: t.name, summary: t.summary, best_for: t.bestFor, grp: t.group, recommended: Boolean(t.recommended),
    spread_from_pips: t.spreadFromPips, spread_percent: t.spreadPercent, commission_per_lot_minor: t.commissionPerLotCents,
    commission_from: Boolean(t.commissionFrom), min_deposit_minor: t.minDepositCents, leverage_options: [...t.leverageOptions],
    max_leverage: t.maxLeverage, margin_call_percent: t.marginCallPercent, stop_out_percent: t.stopOutPercent,
    platforms: [...t.platforms], currencies: [...t.currencies], cent: Boolean(t.cent), kinds: t.kinds ? [...t.kinds] : null,
    enabled: t.enabled ?? true, sort_order: t.sortOrder ?? 0,
  };
}

const DEFAULTS: readonly CatalogType[] = ACCOUNT_TYPES.map((t, i) => ({ ...t, enabled: true, sortOrder: (i + 1) * 10 }));

/* ------------------------------------------------------------------ */
/* Cleaning a staff edit                                                */
/* ------------------------------------------------------------------ */

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max + 1) : '');
const int = (v: unknown): number | null => {
  const s = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim() : '';
  return /^\d{1,9}$/.test(s) ? Number(s) : null;
};
const bool = (v: unknown) => v === true || v === 'true' || v === 'on';
/** "3.50" → 350 minor units. Two decimals at most; never a float in between. */
export function amountToMinor(v: unknown): number | null {
  const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(typeof v === 'string' ? v.trim().replace(/,/g, '') : typeof v === 'number' ? String(v) : '');
  return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0') : null;
}
const list = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[\s,]+/) : []).map((x) => String(x).trim()).filter(Boolean);

/**
 * Turns a staff form (strings) into a full database row, or says what to fix. `current` is the full list today, so the
 * result is checked together with the other types (the same validateTypes the code used before).
 */
export function cleanTypeEdit(raw: Record<string, unknown>, current: readonly CatalogType[]): { row: AccountTypeRow } | string {
  const id = str(raw.id, 31).toLowerCase();
  if (!/^[a-z][a-z0-9-]{1,30}$/.test(id)) return 'The code must be 2 to 31 small letters, digits or dashes, starting with a letter.';
  const existing = current.find((t) => t.id === id);
  if (raw.isNew === true && existing) return 'An account type with this code already exists.';
  if (raw.isNew !== true && !existing) return 'This account type does not exist.';
  const name = str(raw.name, 40), summary = str(raw.summary, 140), bestFor = str(raw.bestFor, 60);
  if (name.length < 2 || name.length > 40) return 'Write a name of 2 to 40 characters.';
  if (summary.length < 2 || summary.length > 140) return 'Write a summary of 2 to 140 characters.';
  if (bestFor.length < 2 || bestFor.length > 60) return 'Write "best for" in 2 to 60 characters.';
  const group = raw.group === 'professional' ? 'professional' : raw.group === 'standard' ? 'standard' : null;
  if (!group) return 'Pick the group: standard or professional.';
  const spreadFromPips = str(raw.spreadFromPips, 6);
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(spreadFromPips)) return 'Write the shown spread in pips, like 0.2.';
  const spreadPercent = int(raw.spreadPercent);
  if (spreadPercent === null || spreadPercent > 500) return 'Spread percent must be a whole number from 0 to 500.';
  const commission = amountToMinor(raw.commission);
  if (commission === null || commission > 100000) return 'Commission per lot must be an amount from 0 to 1000.00, like 3.50.';
  const minDeposit = amountToMinor(raw.minDeposit);
  if (minDeposit === null || minDeposit > 100_000_000) return 'Minimum deposit must be an amount from 0 to 1,000,000.00.';
  const maxLeverage = int(raw.maxLeverage);
  if (!maxLeverage || maxLeverage > 3000) return 'Maximum leverage must be a whole number from 1 to 3000.';
  const levStrings = list(raw.leverageOptions);
  const leverageOptions = [...new Set(levStrings.map((x) => int(x)))].sort((a, b) => (a ?? 0) - (b ?? 0));
  if (!leverageOptions.length || leverageOptions.length > 20 || leverageOptions.some((l) => !l || l > maxLeverage) || levStrings.length > 40) return 'Leverage choices must be 1 to 20 whole numbers, each up to the maximum.';
  const marginCall = int(raw.marginCallPercent), stopOut = int(raw.stopOutPercent);
  if (!marginCall || marginCall > 1000) return 'Margin call must be a whole percent from 1 to 1000.';
  if (stopOut === null || stopOut >= marginCall) return 'Stop out must be a whole percent below the margin call.';
  const platforms = [...new Set(list(raw.platforms))];
  if (!platforms.length || !platforms.every((p) => (PLATFORMS as readonly string[]).includes(p))) return 'Pick at least one platform.';
  const currencies = [...new Set(list(raw.currencies).map((c) => c.toUpperCase()))];
  if (!currencies.length || currencies.length > 10 || !currencies.every((c) => /^[A-Z]{3}$/.test(c))) return 'Pick 1 to 10 currencies (3-letter codes).';
  const kindsRaw = [...new Set(list(raw.kinds))];
  if (!kindsRaw.every((k) => k === 'real' || k === 'demo')) return 'Account kinds must be real and/or demo.';
  const kinds = kindsRaw.length === 0 || kindsRaw.length === 2 ? null : (kindsRaw as AccountKind[]);
  const sortOrder = int(raw.sortOrder);
  if (sortOrder === null || sortOrder > 1000) return 'Order must be a whole number from 0 to 1000.';
  const cent = bool(raw.cent);
  if (existing && Boolean(existing.cent) !== cent) return 'Cent cannot be switched on or off for a type that exists: existing accounts would change meaning.';
  const row: AccountTypeRow = {
    id, name, summary, best_for: bestFor, grp: group, recommended: bool(raw.recommended), spread_from_pips: spreadFromPips,
    spread_percent: spreadPercent, commission_per_lot_minor: commission, commission_from: bool(raw.commissionFrom),
    min_deposit_minor: minDeposit, leverage_options: leverageOptions as number[], max_leverage: maxLeverage,
    margin_call_percent: marginCall, stop_out_percent: stopOut, platforms: platforms as Platform[], currencies, cent, kinds,
    enabled: raw.enabled === undefined ? (existing?.enabled ?? true) : bool(raw.enabled), sort_order: sortOrder,
  };
  const next = [...current.filter((t) => t.id !== id), rowToType(row)];
  const problems = validateTypes(next);
  if (problems.length) return `Not saved: ${problems[0]}.`;
  if (!next.some((t) => t.enabled)) return 'At least one account type must stay on.';
  return { row };
}

/* ------------------------------------------------------------------ */
/* Loading                                                              */
/* ------------------------------------------------------------------ */

const COLS = `id, name, summary, best_for, grp, recommended, spread_from_pips, spread_percent, commission_per_lot_minor, commission_from,
  min_deposit_minor::text AS min_deposit_minor, leverage_options, max_leverage, margin_call_percent, stop_out_percent, platforms, currencies, cent, kinds, enabled, sort_order`;

export class AccountTypeCatalog {
  private types: readonly CatalogType[];
  private loadedAt = 0;
  private loading: Promise<void> | null = null;

  /** No query = the built-in defaults (tests, memory build). ttlMs = how long a loaded copy is used. */
  constructor(private readonly query?: Query, private readonly ttlMs = 15_000, private readonly now: () => number = Date.now) {
    this.types = DEFAULTS;
  }

  /** Reloads when the copy is older than ttlMs. A failed load keeps the last good copy (the database is the source). */
  async fresh(): Promise<this> {
    if (this.query && this.now() - this.loadedAt > this.ttlMs) await this.refresh();
    return this;
  }

  /** Loads now (after a staff change). Waits for a load already running, then loads again so the change is seen. */
  async refresh(): Promise<void> {
    if (!this.query) return;
    if (this.loading) await this.loading.catch(() => undefined);
    const p = this.load();
    this.loading = p;
    try { await p; } finally { if (this.loading === p) this.loading = null; }
  }

  private async load() {
    const rows = (await this.query!(`SELECT ${COLS} FROM account_types ORDER BY sort_order, id`, [])) as unknown as AccountTypeRow[];
    this.types = rows.map(rowToType);
    this.loadedAt = this.now();
  }

  /** Every type, switched off ones too (existing accounts keep their type). */
  all(): readonly CatalogType[] { return this.types; }
  /** Types a customer may open now. */
  offered(kind?: AccountKind): readonly CatalogType[] { return this.types.filter((t) => t.enabled && (!kind || typeAllows(t, kind))); }
  find(id: string): CatalogType | undefined { return this.types.find((t) => t.id === id); }

  /** Writes one approved row. Runs only from an executed request an admin approved (the database checks it). */
  async save(row: AccountTypeRow, requestId: string): Promise<void> {
    if (!this.query) throw new Error('account types need the database');
    const vals = [row.id, row.name, row.summary, row.best_for, row.grp, row.recommended, row.spread_from_pips, row.spread_percent,
      row.commission_per_lot_minor, row.commission_from, String(row.min_deposit_minor), row.leverage_options, row.max_leverage,
      row.margin_call_percent, row.stop_out_percent, row.platforms, row.currencies, row.cent, row.kinds, row.enabled, row.sort_order, requestId];
    // UPDATE first, then INSERT: a BEFORE INSERT trigger runs before ON CONFLICT would, so an upsert of an edit is refused.
    const upd = await this.query(`UPDATE account_types SET name = $2, summary = $3, best_for = $4, grp = $5, recommended = $6, spread_from_pips = $7,
        spread_percent = $8, commission_per_lot_minor = $9, commission_from = $10, min_deposit_minor = $11::bigint, leverage_options = $12::int[],
        max_leverage = $13, margin_call_percent = $14, stop_out_percent = $15, platforms = $16::text[], currencies = $17::text[], cent = $18,
        kinds = $19::text[], enabled = $20, sort_order = $21, request_id = $22 WHERE id = $1 RETURNING id`, vals);
    if (!upd.length) {
      await this.query(`INSERT INTO account_types (id, name, summary, best_for, grp, recommended, spread_from_pips, spread_percent, commission_per_lot_minor,
          commission_from, min_deposit_minor, leverage_options, max_leverage, margin_call_percent, stop_out_percent, platforms, currencies, cent, kinds,
          enabled, sort_order, request_id)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::bigint, $12::int[], $13, $14, $15, $16::text[], $17::text[], $18, $19::text[], $20, $21, $22)`, vals);
    }
    this.loadedAt = 0;
  }

  /** Change log for one type, newest first (written by the database). */
  async history(id: string, limit = 20): Promise<{ at: Date; requestId: string | null; old: Record<string, unknown> | null; new: Record<string, unknown> }[]> {
    if (!this.query) return [];
    const rows = await this.query(`SELECT at, request_id, old_row, new_row FROM settings_history WHERE section = 'account_types' AND key = $1 ORDER BY id DESC LIMIT $2`, [id, limit]);
    return rows.map((r) => ({ at: r.at as Date, requestId: (r.request_id as string | null) ?? null, old: (r.old_row as Record<string, unknown> | null) ?? null, new: r.new_row as Record<string, unknown> }));
  }
}

/* ------------------------------------------------------------------ */
/* Admin-approved settings section "account_types"                         */
/* ------------------------------------------------------------------ */

const LABEL: Partial<Record<keyof AccountTypeRow, string>> = {
  name: 'name', summary: 'summary', best_for: 'best for', grp: 'group', recommended: 'recommended', spread_from_pips: 'shown spread (pips)',
  spread_percent: 'spread %', commission_per_lot_minor: 'commission per lot (minor units)', commission_from: '"from" commission',
  min_deposit_minor: 'minimum deposit (minor units)', leverage_options: 'leverage choices', max_leverage: 'max leverage',
  margin_call_percent: 'margin call %', stop_out_percent: 'stop out %', platforms: 'platforms', currencies: 'currencies',
  kinds: 'real/demo', enabled: 'on', sort_order: 'order',
};
const show = (v: unknown) => (Array.isArray(v) ? v.join(',') : v === null ? 'both' : String(v));

/** What the approver reads: only the fields that change. */
export function describeTypeChange(before: CatalogType | undefined, row: AccountTypeRow): string {
  if (!before) return `New account type "${row.name}" (${row.id}): spread ${row.spread_percent}%, commission ${row.commission_per_lot_minor}/lot, min deposit ${row.min_deposit_minor}, leverage up to 1:${row.max_leverage}`;
  const old = typeToRow(before) as unknown as Record<string, unknown>;
  const now = row as unknown as Record<string, unknown>;
  const diff = (Object.keys(LABEL) as (keyof AccountTypeRow)[]).filter((k) => show(old[k]) !== show(now[k]))
    .map((k) => `${LABEL[k]} ${show(old[k])} → ${show(now[k])}`);
  return `Account type "${row.name}" (${row.id}): ${diff.length ? diff.join('; ') : 'no change'}`;
}

/** The handler the Admin CMS wires into StaffService (settings section "account_types"). */
export function accountTypesSection(catalog: AccountTypeCatalog) {
  return {
    async clean(raw: Record<string, unknown>) {
      await catalog.refresh();
      const r = cleanTypeEdit(raw, catalog.all());
      if (typeof r === 'string') return r;
      const before = catalog.find(r.row.id);
      if (before && describeTypeChange(before, r.row).endsWith('no change')) return 'Nothing changed.';
      return { rows: [r.row as unknown as Record<string, unknown>], summary: describeTypeChange(before, r.row) };
    },
    async apply(rows: Record<string, unknown>[], requestId: string) {
      await catalog.refresh();
      const row = rows[0] as unknown as AccountTypeRow;
      // Checked again with today's other types: two requests approved one after the other must not break the set together.
      const next = [...catalog.all().filter((t) => t.id !== row.id), rowToType(row)];
      const problems = validateTypes(next);
      if (problems.length) throw new Error(`account type no longer valid: ${problems[0]}`);
      if (!next.some((t) => t.enabled)) throw new Error('at least one account type must stay on');
      await catalog.save(row, requestId);
      await catalog.refresh();
      return { accountType: row.id };
    },
  };
}
