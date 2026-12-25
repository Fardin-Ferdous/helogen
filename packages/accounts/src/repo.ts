/**
 * Storage for trading accounts. EVERY read and write takes the owner's user id and puts it in
 * the WHERE clause, so one user can never see or change another user's account, even with a
 * guessed or stolen account id (roadmap Phase 3 gate: "no cross-user access").
 * The trading password hash is written, never read back: nothing here needs it (the trading server checks the
 * password), and the staff panel, which reads accounts too, must never hold a customer's password hash.
 */
import { randomUUID } from 'node:crypto';
import type { Query } from '@helogen/identity';
import type { AccountKind, Platform } from './types.ts';

export interface TradingAccount {
  id: string;
  userId: string;
  number: string;
  kind: AccountKind;
  typeId: string;
  platform: Platform;
  currency: string;
  leverage: number;
  nickname: string;
  status: 'active' | 'archived';
  /** Demo accounts only; integer minor units. Real balances come from the ledger (Phase 4). */
  demoBalanceMinor: bigint | null;
  server: string;
  createdAt: Date;
  archivedAt: Date | null;
}

export type NewAccount = Omit<TradingAccount, 'id' | 'status' | 'createdAt' | 'archivedAt'> & { tradingPasswordHash: string };
export type AccountAction = 'open' | 'rename' | 'leverage' | 'trading_password' | 'demo_balance' | 'archive' | 'reinstate';
export interface AccountEvent { action: AccountAction; details: Record<string, unknown>; at: Date }

export interface AccountsRepo {
  /** Atomic: refuses when the user already has `limit` active accounts of this kind. */
  create(a: NewAccount, limit: number): Promise<TradingAccount | 'limit' | 'number_taken'>;
  list(userId: string): Promise<TradingAccount[]>;
  get(userId: string, id: string): Promise<TradingAccount | null>;
  setNickname(userId: string, id: string, nickname: string): Promise<boolean>;
  setLeverage(userId: string, id: string, leverage: number): Promise<boolean>;
  setTradingPassword(userId: string, id: string, hash: string): Promise<boolean>;
  /** Demo + active only. */
  setDemoBalance(userId: string, id: string, minor: bigint): Promise<boolean>;
  archive(userId: string, id: string, at: Date): Promise<boolean>;
  /** Atomic with the same active-account limit as create. */
  reinstate(userId: string, id: string, limit: number): Promise<'ok' | 'limit' | 'missing'>;
  addEvent(userId: string, accountId: string, action: AccountAction, details: Record<string, unknown>, at: Date): Promise<void>;
  listEvents(userId: string, accountId: string, limit: number): Promise<AccountEvent[]>;
  enqueue(dedupeKey: string, kind: string, payload: Record<string, unknown>): Promise<boolean>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: string) => UUID.test(s);

/* ================================================================== */
export class MemoryAccountsRepo implements AccountsRepo {
  rows = new Map<string, TradingAccount>();
  /** Kept apart from the rows, like the column no read selects. */
  passwordHashes = new Map<string, string>();
  events: (AccountEvent & { userId: string; accountId: string })[] = [];
  outbox = new Map<string, { kind: string; payload: Record<string, unknown> }>();
  private lock: Promise<void> = Promise.resolve();

  /** Serialises writes like a database row lock would. */
  private async locked<T>(fn: () => T): Promise<T> {
    const prev = this.lock;
    let release!: () => void;
    this.lock = new Promise((r) => (release = r));
    await prev;
    try { return fn(); } finally { release(); }
  }
  private own(userId: string, id: string) {
    const a = this.rows.get(id);
    return a && a.userId === userId ? a : null;
  }
  private active(userId: string, kind: AccountKind) {
    return [...this.rows.values()].filter((a) => a.userId === userId && a.kind === kind && a.status === 'active').length;
  }

  create(a: NewAccount, limit: number) {
    return this.locked(() => {
      if (this.active(a.userId, a.kind) >= limit) return 'limit' as const;
      if ([...this.rows.values()].some((x) => x.number === a.number)) return 'number_taken' as const;
      const { tradingPasswordHash, ...rest } = a;
      const row: TradingAccount = { ...rest, id: randomUUID(), status: 'active', createdAt: new Date(), archivedAt: null };
      this.rows.set(row.id, row);
      this.passwordHashes.set(row.id, tradingPasswordHash);
      return { ...row };
    });
  }
  async list(userId: string) {
    return [...this.rows.values()].filter((a) => a.userId === userId).sort((x, y) => +x.createdAt - +y.createdAt).map((a) => ({ ...a }));
  }
  async get(userId: string, id: string) { const a = this.own(userId, id); return a ? { ...a } : null; }
  async setNickname(userId: string, id: string, nickname: string) { const a = this.own(userId, id); if (!a) return false; a.nickname = nickname; return true; }
  async setLeverage(userId: string, id: string, leverage: number) { const a = this.own(userId, id); if (!a || a.status !== 'active') return false; a.leverage = leverage; return true; }
  async setTradingPassword(userId: string, id: string, hash: string) { const a = this.own(userId, id); if (!a || a.status !== 'active') return false; this.passwordHashes.set(id, hash); return true; }
  async setDemoBalance(userId: string, id: string, minor: bigint) {
    const a = this.own(userId, id); if (!a || a.kind !== 'demo' || a.status !== 'active') return false; a.demoBalanceMinor = minor; return true;
  }
  archive(userId: string, id: string, at: Date) {
    return this.locked(() => { const a = this.own(userId, id); if (!a || a.status !== 'active') return false; a.status = 'archived'; a.archivedAt = at; return true; });
  }
  reinstate(userId: string, id: string, limit: number) {
    return this.locked(() => {
      const a = this.own(userId, id);
      if (!a || a.status !== 'archived') return 'missing' as const;
      if (this.active(userId, a.kind) >= limit) return 'limit' as const;
      a.status = 'active'; a.archivedAt = null;
      return 'ok' as const;
    });
  }
  async addEvent(userId: string, accountId: string, action: AccountAction, details: Record<string, unknown>, at: Date) {
    this.events.push({ userId, accountId, action, details: { ...details }, at });
  }
  async listEvents(userId: string, accountId: string, limit: number) {
    // Newest first; same time → later insert first (like ORDER BY at DESC, id DESC in PostgreSQL).
    return this.events.map((e, i) => ({ e, i })).filter(({ e }) => e.userId === userId && e.accountId === accountId)
      .sort((a, b) => +b.e.at - +a.e.at || b.i - a.i).slice(0, limit).map(({ e: { action, details, at } }) => ({ action, details, at }));
  }
  async enqueue(key: string, kind: string, payload: Record<string, unknown>) {
    if (this.outbox.has(key)) return false;
    this.outbox.set(key, { kind, payload });
    return true;
  }
}

/* ================================================================== */
const COLS = 'id, user_id, number, kind, type_id, platform, currency, leverage, nickname, status, demo_balance_minor, server, created_at, archived_at';
const toDate = (v: unknown) => (v instanceof Date ? v : new Date(String(v)));
const toAccount = (r: Record<string, unknown>): TradingAccount => ({
  id: String(r.id), userId: String(r.user_id), number: String(r.number), kind: r.kind as AccountKind, typeId: String(r.type_id),
  platform: r.platform as Platform, currency: String(r.currency), leverage: Number(r.leverage), nickname: String(r.nickname ?? ''),
  status: r.status as TradingAccount['status'],
  demoBalanceMinor: r.demo_balance_minor === null || r.demo_balance_minor === undefined ? null : BigInt(String(r.demo_balance_minor)),
  server: String(r.server), createdAt: toDate(r.created_at), archivedAt: r.archived_at ? toDate(r.archived_at) : null,
});

export class PgAccountsRepo implements AccountsRepo {
  constructor(private readonly q: Query) {}

  async create(a: NewAccount, limit: number) {
    // The counter row is locked by the UPDATE, so racing requests queue up and re-check the limit.
    try {
      const rows = await this.q(
        `WITH slot AS (
           INSERT INTO account_counters (user_id, kind, active) VALUES ($1, $2, 1)
           ON CONFLICT (user_id, kind) DO UPDATE SET active = account_counters.active + 1 WHERE account_counters.active < $11
           RETURNING 1
         )
         INSERT INTO trading_accounts (user_id, kind, number, type_id, platform, currency, leverage, nickname, trading_password_hash, demo_balance_minor, server)
         SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10::bigint, $12 FROM slot
         RETURNING ${COLS}`,
        [a.userId, a.kind, a.number, a.typeId, a.platform, a.currency, a.leverage, a.nickname, a.tradingPasswordHash,
          a.demoBalanceMinor === null ? null : a.demoBalanceMinor.toString(), limit, a.server]);
      return rows[0] ? toAccount(rows[0]) : 'limit';
    } catch (e) {
      if (/duplicate key|23505/.test(String((e as Error)?.message ?? e)) && /number/.test(String((e as Error)?.message ?? e))) return 'number_taken';
      throw e;
    }
  }
  async list(userId: string) { return (await this.q(`SELECT ${COLS} FROM trading_accounts WHERE user_id = $1 ORDER BY created_at, number`, [userId])).map(toAccount); }
  async get(userId: string, id: string) {
    if (!isUuid(id)) return null;
    const r = (await this.q(`SELECT ${COLS} FROM trading_accounts WHERE id = $1 AND user_id = $2`, [id, userId]))[0];
    return r ? toAccount(r) : null;
  }
  private async upd(sql: string, params: unknown[]) {
    if (!isUuid(String(params[0]))) return false;
    return (await this.q(sql, params)).length === 1;
  }
  setNickname(userId: string, id: string, nickname: string) {
    return this.upd(`UPDATE trading_accounts SET nickname = $3 WHERE id = $1 AND user_id = $2 RETURNING id`, [id, userId, nickname]);
  }
  setLeverage(userId: string, id: string, leverage: number) {
    return this.upd(`UPDATE trading_accounts SET leverage = $3 WHERE id = $1 AND user_id = $2 AND status = 'active' RETURNING id`, [id, userId, leverage]);
  }
  setTradingPassword(userId: string, id: string, hash: string) {
    return this.upd(`UPDATE trading_accounts SET trading_password_hash = $3 WHERE id = $1 AND user_id = $2 AND status = 'active' RETURNING id`, [id, userId, hash]);
  }
  setDemoBalance(userId: string, id: string, minor: bigint) {
    return this.upd(`UPDATE trading_accounts SET demo_balance_minor = $3::bigint WHERE id = $1 AND user_id = $2 AND kind = 'demo' AND status = 'active' RETURNING id`, [id, userId, minor.toString()]);
  }
  archive(userId: string, id: string, at: Date) {
    return this.upd(
      `WITH a AS (UPDATE trading_accounts SET status = 'archived', archived_at = $3 WHERE id = $1 AND user_id = $2 AND status = 'active' RETURNING user_id, kind),
            c AS (UPDATE account_counters SET active = active - 1 FROM a WHERE account_counters.user_id = a.user_id AND account_counters.kind = a.kind RETURNING 1)
       SELECT 1 AS ok FROM a`, [id, userId, at]);
  }
  async reinstate(userId: string, id: string, limit: number) {
    const acct = await this.get(userId, id);
    if (!acct || acct.status !== 'archived') return 'missing' as const;
    const rows = await this.q(
      `WITH slot AS (UPDATE account_counters SET active = active + 1 WHERE user_id = $2 AND kind = $3 AND active < $4 RETURNING 1)
       UPDATE trading_accounts SET status = 'active', archived_at = NULL FROM slot WHERE id = $1 AND user_id = $2 AND status = 'archived' RETURNING id`,
      [id, userId, acct.kind, limit]);
    return rows.length === 1 ? ('ok' as const) : ('limit' as const);
  }
  async addEvent(userId: string, accountId: string, action: AccountAction, details: Record<string, unknown>, at: Date) {
    await this.q(`INSERT INTO account_events (user_id, account_id, action, details, at) VALUES ($1, $2, $3, $4::jsonb, $5) RETURNING id`, [userId, accountId, action, JSON.stringify(details), at]);
  }
  async listEvents(userId: string, accountId: string, limit: number) {
    if (!isUuid(accountId)) return [];
    const rows = await this.q(`SELECT action, details, at FROM account_events WHERE user_id = $1 AND account_id = $2 ORDER BY at DESC, id DESC LIMIT $3`, [userId, accountId, Math.min(limit, 100)]);
    return rows.map((r) => ({ action: r.action as AccountAction, details: (typeof r.details === 'string' ? JSON.parse(r.details) : r.details) as Record<string, unknown>, at: toDate(r.at) }));
  }
  async enqueue(key: string, kind: string, payload: Record<string, unknown>) {
    return (await this.q(`INSERT INTO outbox (kind, dedupe_key, payload) VALUES ($1, $2, $3::jsonb) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`, [kind, key, JSON.stringify(payload)])).length === 1;
  }
}
