/**
 * A-book / B-book routing (platform brief Step 9). Each new REAL trade is put in a book when it opens:
 *  - 'b': Helogen takes the other side (the house's own risk, capped by the house limit);
 *  - 'a': the trade is copied to the liquidity provider (LP) by an LP order written with the trade (see lp.ts).
 * Rules, most specific first: the customer, the customer's pricing group, the symbol, then the default.
 * Demo trades are always 'b'. Rules change only through a request an admin approved; the database checks each row.
 */
import type { Query } from '@helogen/identity';

export type Book = 'a' | 'b';
export interface RouteRow { scope: string; book: Book; active: boolean; note: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SYMBOL = /^[A-Z0-9]{3,12}$/;
const GROUP = /^[a-z0-9][a-z0-9_-]{1,39}$/;

/** The book for a trade from the rules (pure). Unknown or missing rules: 'b'. */
export function pickBook(rules: ReadonlyMap<string, RouteRow>, who: { userId: string; group: string | null; symbol: string }): Book {
  for (const scope of [`user:${who.userId}`, who.group ? `group:${who.group}` : '', `symbol:${who.symbol}`, 'default']) {
    const r = scope ? rules.get(scope) : undefined;
    if (r?.active) return r.book;
  }
  return 'b';
}

/** A staff form → one rule row, or what to fix. */
export function cleanRoute(raw: Record<string, unknown>, known: { symbols: ReadonlySet<string>; groups: ReadonlySet<string> }): RouteRow | string {
  const kind = String(raw.kind ?? '').trim();
  const value = String(raw.value ?? '').trim();
  let scope: string;
  if (kind === 'default') scope = 'default';
  else if (kind === 'symbol') {
    const s = value.toUpperCase();
    if (!SYMBOL.test(s) || !known.symbols.has(s)) return 'Pick a symbol from the Markets list.';
    scope = `symbol:${s}`;
  } else if (kind === 'group') {
    const g = value.toLowerCase();
    if (!GROUP.test(g) || !known.groups.has(g)) return 'Pick a pricing group from the list.';
    scope = `group:${g}`;
  } else if (kind === 'user') {
    const u = value.toLowerCase();
    if (!UUID.test(u)) return 'Paste the customer ID (from the Customers page).';
    scope = `user:${u}`;
  } else return 'Choose who the rule is for.';
  const book = raw.book === 'a' || raw.book === 'b' ? raw.book : null;
  if (!book) return 'Choose A book or B book.';
  const active = raw.active === undefined ? true : raw.active === true || raw.active === 'true' || raw.active === 'on';
  if (scope === 'default' && !active) return 'The default rule cannot be switched off.';
  const note = String(raw.note ?? '').trim();
  if (note.length > 200) return 'Keep the note under 200 characters.';
  return { scope, book, active, note };
}

export function scopeText(scope: string): string {
  if (scope === 'default') return 'Everyone else';
  const [k, v] = [scope.slice(0, scope.indexOf(':')), scope.slice(scope.indexOf(':') + 1)];
  return k === 'symbol' ? `Symbol ${v}` : k === 'group' ? `Pricing group ${v}` : `Customer ${v.slice(0, 8)}…`;
}
export const bookText = (b: Book) => (b === 'a' ? 'A book (to the LP)' : 'B book (house)');

/** Rules and each customer's pricing group, cached for a short time. Without a database everything is 'b'. */
export class RoutingBook {
  private rules = new Map<string, RouteRow>();
  private loadedAt = 0;
  constructor(private readonly query?: Query, private readonly ttlMs = 15_000, private readonly now: () => number = Date.now) {}

  async load(force = false): Promise<void> {
    if (!this.query || (!force && this.now() - this.loadedAt <= this.ttlMs)) return;
    const rows = await this.query(`SELECT scope, book, active, note FROM routing_rules`, []);
    this.rules = new Map(rows.map((r) => [String(r.scope), { scope: String(r.scope), book: r.book === 'a' ? 'a' : 'b', active: Boolean(r.active), note: String(r.note ?? '') }]));
    this.loadedAt = this.now();
  }

  async bookFor(userId: string, symbol: string): Promise<Book> {
    if (!this.query) return 'b';
    await this.load();
    if (![...this.rules.values()].some((r) => r.active && r.book === 'a')) return 'b'; // nothing routes to A: skip the lookup
    const g = (await this.query(`SELECT group_code FROM client_pricing WHERE user_id = $1`, [userId]))[0];
    return pickBook(this.rules, { userId, group: g?.group_code ? String(g.group_code) : null, symbol });
  }

  async list(force = false): Promise<RouteRow[]> {
    await this.load(force);
    return [...this.rules.values()].sort((a, b) => (a.scope === 'default' ? -1 : b.scope === 'default' ? 1 : a.scope.localeCompare(b.scope)));
  }

  async save(r: RouteRow, requestId: string): Promise<void> {
    if (!this.query) throw new Error('routing needs the database');
    const v = [r.scope, r.book, r.active, r.note, requestId];
    const upd = await this.query(`UPDATE routing_rules SET book = $2, active = $3, note = $4, request_id = $5 WHERE scope = $1 RETURNING scope`, v);
    if (!upd.length) await this.query(`INSERT INTO routing_rules (scope, book, active, note, request_id) VALUES ($1, $2, $3, $4, $5)`, v);
    this.loadedAt = 0;
  }
}

/** Admin-approved settings section "routing_rules". */
export function routingSections(book: RoutingBook, symbols: () => Promise<string[]>, groups: () => Promise<string[]>, customerExists: (id: string) => Promise<boolean>) {
  const line = (r: RouteRow) => `${bookText(r.book)}${r.active ? '' : ' (off)'}`;
  return {
    routing_rules: {
      async clean(raw: Record<string, unknown>) {
        const r = cleanRoute(raw, { symbols: new Set(await symbols()), groups: new Set(await groups()) });
        if (typeof r === 'string') return r;
        if (r.scope.startsWith('user:') && !(await customerExists(r.scope.slice(5)))) return 'No customer has this ID.';
        const before = (await book.list(true)).find((x) => x.scope === r.scope);
        if (before && before.book === r.book && before.active === r.active && before.note === r.note) return 'Nothing changed.';
        if (!before && !r.active) return 'There is no such rule to switch off.';
        return { rows: [r as unknown as Record<string, unknown>], summary: `Routing ${scopeText(r.scope)}: ${before ? line(before) : 'no rule'} → ${line(r)}${r.note ? ` (${r.note})` : ''}` };
      },
      async apply(rows: Record<string, unknown>[], requestId: string) {
        const r = rows[0] as unknown as RouteRow;
        await book.save(r, requestId);
        return { routing: r.scope };
      },
    },
  };
}
