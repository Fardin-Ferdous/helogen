/**
 * Trading accounts: open, list, rename, change leverage, change trading password,
 * archive / reinstate, set demo balance.
 *
 * Safety rules (CLAUDE.md 2, 6, 8, 10, 13):
 *  - Every call takes the signed-in user; storage filters by that user. A foreign or made-up
 *    account id gives the same "not found" as a missing one (nothing leaks).
 *  - Leverage and trading-password changes need a fresh "confirm it is you".
 *  - The trading password must differ from the sign-in password; it is stored only as a hash.
 *    For the trading server it travels sealed (AES-GCM, bound to the account) in the outbox.
 *  - Real balances come from the ledger (Phase 4); a real account with money cannot be archived.
 */
import { randomInt } from 'node:crypto';
import { z } from 'zod';
import { verifyPassword, hashPassword, DEFAULT_SCRYPT, type ScryptParams, type FieldCipher, type User, type RateLimiter, type Query } from '@helogen/identity';
import { ACCOUNT_LIMITS, ACCOUNT_WRITE_LIMIT, DEMO_BALANCE, typeAllows, leverageAllowed, type AccountKind, type AccountType, type Platform } from './types.ts';
import { AccountTypeCatalog } from './catalog.ts';
import type { AccountsRepo, TradingAccount, AccountEvent } from './repo.ts';

export interface AccountsConfig {
  repo: AccountsRepo;
  cipher: FieldCipher;
  now?: () => Date;
  scrypt?: ScryptParams;
  /** Real balance in minor units, from the ledger (Phase 4). Until then every real account has 0. */
  realBalance?: (accountId: string) => Promise<bigint>;
  servers?: { real: string; demo: string };
  /** Limits heavy actions per user (open account, change trading password). */
  limiter?: RateLimiter;
  /** Account types from the database (Step 1). Default: the built-in types (tests, memory build). */
  catalog?: AccountTypeCatalog;
  /** What else stops archiving (open trades, pending orders, a copy strategy): the message to show, or null. */
  archiveBlock?: (accountId: string) => Promise<string | null>;
}

/** Who is acting. `reauthOk` = they confirmed it is them in the last 5 minutes. */
export interface Actor { user: Pick<User, 'id' | 'passwordHash' | 'status'>; reauthOk: boolean }

export type Fail<C extends string> = { ok: false; code: C; message: string };
const fail = <C extends string>(code: C, message: string): Fail<C> => ({ ok: false, code, message });

export const ACCOUNT_MESSAGES = {
  notFound: 'Account not found.',
  reauth: 'Please confirm it is you first.',
  limit: 'You have reached the most active accounts. Archive one first.',
  leverage: 'Choose a leverage from the list.',
  type: 'Choose an account type.',
  platform: 'Choose a platform.',
  currency: 'Choose a currency.',
  nickname: 'Use 40 characters or fewer.',
  pwRules: 'Use 8–15 characters with upper and lower case letters, a number and a special character.',
  pwSame: 'Use a different password from your sign-in password.',
  demoOnly: 'Only demo accounts can change their balance.',
  demoRange: 'Choose an amount from 1 to 1,000,000.',
  archived: 'This account is archived. Reinstate it first.',
  hasMoney: 'Move the money out before archiving this account.',
  staffLimit: 'This customer already has the most active accounts. Archive one first.',
  busy: 'Something went wrong. Please try again.',
  slowDown: 'Too many changes. Wait a few minutes and try again.',
  total: 'You have too many accounts. Contact support to remove old ones.',
} as const;

/** 8–15 printable characters, no spaces, with upper and lower case letters, a number and a special character. */
export function tradingPasswordOk(pw: string): boolean {
  return /^[\x21-\x7E]{8,15}$/.test(pw) && /[a-z]/.test(pw) && /[A-Z]/.test(pw) && /\d/.test(pw) && /[^A-Za-z0-9]/.test(pw);
}

/** Minor-unit digits for the currencies we offer. */
export function minorDigits(currency: string): number {
  return currency === 'JPY' ? 0 : 2;
}

const cleanNickname = (s: unknown) => String(s ?? '').normalize('NFKC').replace(/[\u0000-\u001F\u007F​-‏‪-‮⁦-⁩]/g, '').trim();

const OpenInput = z.object({
  kind: z.enum(['real', 'demo']),
  typeId: z.string().max(40),
  platform: z.enum(['helogen', 'mt5']),
  currency: z.string().regex(/^[A-Z]{3}$/),
  leverage: z.coerce.number().int(),
  nickname: z.string().max(200).optional().default(''),
  tradingPassword: z.string().max(64),
  demoBalanceUnits: z.coerce.number().int().optional(),
});

export interface AccountView {
  id: string; number: string; kind: AccountKind; type: AccountType; platform: Platform; currency: string;
  leverage: number; nickname: string; status: 'active' | 'archived'; balanceMinor: bigint; server: string; createdAt: Date;
}

export class AccountsService {
  private readonly now: () => Date;
  private readonly scrypt: ScryptParams;
  private readonly servers: { real: string; demo: string };
  readonly catalog: AccountTypeCatalog;

  constructor(private readonly cfg: AccountsConfig) {
    this.catalog = cfg.catalog ?? new AccountTypeCatalog();
    this.now = cfg.now ?? (() => new Date());
    this.scrypt = cfg.scrypt ?? DEFAULT_SCRYPT;
    this.servers = cfg.servers ?? { real: 'Helogen-Real', demo: 'Helogen-Demo' };
  }

  /** Types a customer may open now (switched-off types are hidden; accounts that have one keep it). */
  async types(kind?: AccountKind): Promise<readonly AccountType[]> {
    return (await this.catalog.fresh()).offered(kind);
  }

  private async view(a: TradingAccount): Promise<AccountView> {
    const balanceMinor = a.kind === 'demo' ? (a.demoBalanceMinor ?? 0n) : await (this.cfg.realBalance?.(a.id) ?? Promise.resolve(0n));
    return {
      id: a.id, number: a.number, kind: a.kind, type: (await this.catalog.fresh()).find(a.typeId) ?? this.catalog.all()[0]!, platform: a.platform, currency: a.currency,
      leverage: a.leverage, nickname: a.nickname, status: a.status, balanceMinor, server: a.server, createdAt: a.createdAt,
    };
  }

  async list(actor: Actor): Promise<AccountView[]> {
    return Promise.all((await this.cfg.repo.list(actor.user.id)).map((a) => this.view(a)));
  }

  async get(actor: Actor, id: unknown): Promise<AccountView | null> {
    const a = await this.cfg.repo.get(actor.user.id, String(id ?? ''));
    return a ? this.view(a) : null;
  }

  async history(actor: Actor, id: unknown): Promise<AccountEvent[]> {
    return this.cfg.repo.listEvents(actor.user.id, String(id ?? ''), 20);
  }

  private async checkTradingPassword(actor: Actor, pw: string): Promise<Fail<'password'> | null> {
    if (!tradingPasswordOk(pw)) return fail('password', ACCOUNT_MESSAGES.pwRules);
    if ((await verifyPassword(pw, actor.user.passwordHash, this.scrypt)).ok) return fail('password', ACCOUNT_MESSAGES.pwSame);
    return null;
  }

  private async allowWrite(actor: Actor): Promise<boolean> {
    return !this.cfg.limiter || (await this.cfg.limiter.hit(ACCOUNT_WRITE_LIMIT, actor.user.id)).allowed;
  }

  private newNumber(kind: AccountKind): string {
    // Real accounts: 8 digits starting 1–4; demo: 8 digits starting 5–9. Random, so not guessable in order.
    const first = kind === 'real' ? randomInt(1, 5) : randomInt(5, 10);
    return `${first}${String(randomInt(0, 10_000_000)).padStart(7, '0')}`;
  }

  private async toServer(a: TradingAccount, type: string, extra: Record<string, unknown> = {}) {
    await this.cfg.repo.enqueue(`trading:${type}:${a.id}:${this.now().getTime()}:${randomInt(0, 1e9)}`, 'trading', {
      type, accountId: a.id, number: a.number, server: a.server, platform: a.platform, ...extra,
    });
  }

  /* ---------------- open ---------------- */
  async open(actor: Actor, raw: unknown): Promise<{ ok: true; account: AccountView } | Fail<'input' | 'type' | 'platform' | 'currency' | 'leverage' | 'nickname' | 'password' | 'demo' | 'limit' | 'total' | 'slow_down' | 'busy'>> {
    if (!(await this.allowWrite(actor))) return fail('slow_down', ACCOUNT_MESSAGES.slowDown);
    const p = OpenInput.safeParse(raw);
    if (!p.success) return fail('input', ACCOUNT_MESSAGES.type);
    const i = p.data;
    const type = (await this.catalog.fresh()).find(i.typeId);
    if (!type || !type.enabled || !typeAllows(type, i.kind)) return fail('type', ACCOUNT_MESSAGES.type);
    if (!type.platforms.includes(i.platform)) return fail('platform', ACCOUNT_MESSAGES.platform);
    if (!type.currencies.includes(i.currency)) return fail('currency', ACCOUNT_MESSAGES.currency);
    if (!leverageAllowed(type, i.leverage)) return fail('leverage', ACCOUNT_MESSAGES.leverage);
    const nickname = cleanNickname(i.nickname);
    if (nickname.length > 40) return fail('nickname', ACCOUNT_MESSAGES.nickname);
    const pwProblem = await this.checkTradingPassword(actor, i.tradingPassword);
    if (pwProblem) return pwProblem;

    let demoBalanceMinor: bigint | null = null;
    if (i.kind === 'demo') {
      const units = i.demoBalanceUnits ?? DEMO_BALANCE.defaultUnits;
      if (units < DEMO_BALANCE.minUnits || units > DEMO_BALANCE.maxUnits) return fail('demo', ACCOUNT_MESSAGES.demoRange);
      demoBalanceMinor = BigInt(units) * 10n ** BigInt(minorDigits(i.currency));
    }
    const total = (await this.cfg.repo.list(actor.user.id)).filter((a) => a.kind === i.kind).length;
    if (total >= (i.kind === 'real' ? ACCOUNT_LIMITS.realTotal : ACCOUNT_LIMITS.demoTotal)) return fail('total', ACCOUNT_MESSAGES.total);
    const hash = await hashPassword(i.tradingPassword, this.scrypt);
    const limit = i.kind === 'real' ? ACCOUNT_LIMITS.realActive : ACCOUNT_LIMITS.demoActive;
    for (let attempt = 0; attempt < 5; attempt++) {
      const r = await this.cfg.repo.create({
        userId: actor.user.id, number: this.newNumber(i.kind), kind: i.kind, typeId: type.id, platform: i.platform, currency: i.currency,
        leverage: i.leverage, nickname, tradingPasswordHash: hash, demoBalanceMinor, server: i.kind === 'real' ? this.servers.real : this.servers.demo,
      }, limit);
      if (r === 'limit') return fail('limit', ACCOUNT_MESSAGES.limit);
      if (r === 'number_taken') continue;
      await this.cfg.repo.addEvent(actor.user.id, r.id, 'open', { kind: r.kind, type: r.typeId, platform: r.platform, currency: r.currency, leverage: r.leverage }, this.now());
      await this.toServer(r, 'account_open', {
        type_id: r.typeId, currency: r.currency, leverage: r.leverage, demoBalanceMinor: demoBalanceMinor?.toString() ?? null,
        passwordSealed: this.cfg.cipher.encrypt(i.tradingPassword, `trading:${r.id}`),
      });
      return { ok: true, account: await this.view(r) };
    }
    return fail('busy', ACCOUNT_MESSAGES.busy);
  }

  /* ---------------- actions ---------------- */
  private async owned(actor: Actor, id: unknown) {
    return this.cfg.repo.get(actor.user.id, String(id ?? ''));
  }

  async rename(actor: Actor, id: unknown, rawNickname: unknown) {
    const a = await this.owned(actor, id);
    if (!a) return fail('not_found', ACCOUNT_MESSAGES.notFound);
    const nickname = cleanNickname(rawNickname);
    if (nickname.length > 40) return fail('nickname', ACCOUNT_MESSAGES.nickname);
    if (!(await this.cfg.repo.setNickname(actor.user.id, a.id, nickname))) return fail('not_found', ACCOUNT_MESSAGES.notFound);
    await this.cfg.repo.addEvent(actor.user.id, a.id, 'rename', { nickname }, this.now());
    return { ok: true as const };
  }

  async changeLeverage(actor: Actor, id: unknown, rawLeverage: unknown) {
    if (!actor.reauthOk) return fail('reauth', ACCOUNT_MESSAGES.reauth);
    const a = await this.owned(actor, id);
    if (!a) return fail('not_found', ACCOUNT_MESSAGES.notFound);
    if (a.status !== 'active') return fail('archived', ACCOUNT_MESSAGES.archived);
    const leverage = Number(rawLeverage);
    const type = (await this.catalog.fresh()).find(a.typeId);
    if (!type || !leverageAllowed(type, leverage)) return fail('leverage', ACCOUNT_MESSAGES.leverage);
    if (!(await this.cfg.repo.setLeverage(actor.user.id, a.id, leverage))) return fail('not_found', ACCOUNT_MESSAGES.notFound);
    await this.cfg.repo.addEvent(actor.user.id, a.id, 'leverage', { from: a.leverage, to: leverage }, this.now());
    await this.toServer(a, 'leverage', { leverage });
    return { ok: true as const };
  }

  async changeTradingPassword(actor: Actor, id: unknown, rawPassword: unknown) {
    if (!actor.reauthOk) return fail('reauth', ACCOUNT_MESSAGES.reauth);
    const a = await this.owned(actor, id);
    if (!a) return fail('not_found', ACCOUNT_MESSAGES.notFound);
    if (a.status !== 'active') return fail('archived', ACCOUNT_MESSAGES.archived);
    if (!(await this.allowWrite(actor))) return fail('slow_down', ACCOUNT_MESSAGES.slowDown);
    const pw = String(rawPassword ?? '').slice(0, 64);
    const problem = await this.checkTradingPassword(actor, pw);
    if (problem) return problem;
    if (!(await this.cfg.repo.setTradingPassword(actor.user.id, a.id, await hashPassword(pw, this.scrypt)))) return fail('not_found', ACCOUNT_MESSAGES.notFound);
    await this.cfg.repo.addEvent(actor.user.id, a.id, 'trading_password', {}, this.now());
    await this.toServer(a, 'trading_password', { passwordSealed: this.cfg.cipher.encrypt(pw, `trading:${a.id}`) });
    return { ok: true as const };
  }

  async setDemoBalance(actor: Actor, id: unknown, rawUnits: unknown) {
    const a = await this.owned(actor, id);
    if (!a) return fail('not_found', ACCOUNT_MESSAGES.notFound);
    if (a.kind !== 'demo') return fail('demo_only', ACCOUNT_MESSAGES.demoOnly);
    if (a.status !== 'active') return fail('archived', ACCOUNT_MESSAGES.archived);
    const units = Number(rawUnits);
    if (!Number.isInteger(units) || units < DEMO_BALANCE.minUnits || units > DEMO_BALANCE.maxUnits) return fail('demo', ACCOUNT_MESSAGES.demoRange);
    const minor = BigInt(units) * 10n ** BigInt(minorDigits(a.currency));
    if (!(await this.cfg.repo.setDemoBalance(actor.user.id, a.id, minor))) return fail('not_found', ACCOUNT_MESSAGES.notFound);
    await this.cfg.repo.addEvent(actor.user.id, a.id, 'demo_balance', { minor: minor.toString() }, this.now());
    await this.toServer(a, 'demo_balance', { minor: minor.toString() });
    return { ok: true as const };
  }

  /** Money on a real account, or anything still open on it, stops archiving. */
  private async archiveProblem(a: TradingAccount): Promise<Fail<'has_money' | 'busy'> | null> {
    if (a.kind === 'real' && (await (this.cfg.realBalance?.(a.id) ?? Promise.resolve(0n))) !== 0n) return fail('has_money', ACCOUNT_MESSAGES.hasMoney);
    const busy = await this.cfg.archiveBlock?.(a.id);
    return busy ? fail('busy', busy) : null;
  }

  async archive(actor: Actor, id: unknown) {
    const a = await this.owned(actor, id);
    if (!a) return fail('not_found', ACCOUNT_MESSAGES.notFound);
    const problem = await this.archiveProblem(a);
    if (problem) return problem;
    if (!(await this.cfg.repo.archive(actor.user.id, a.id, this.now()))) return fail('not_found', ACCOUNT_MESSAGES.notFound);
    await this.cfg.repo.addEvent(actor.user.id, a.id, 'archive', {}, this.now());
    await this.toServer(a, 'archive');
    return { ok: true as const };
  }

  async reinstate(actor: Actor, id: unknown) {
    const a = await this.owned(actor, id);
    if (!a) return fail('not_found', ACCOUNT_MESSAGES.notFound);
    const limit = a.kind === 'real' ? ACCOUNT_LIMITS.realActive : ACCOUNT_LIMITS.demoActive;
    const r = await this.cfg.repo.reinstate(actor.user.id, a.id, limit);
    if (r === 'limit') return fail('limit', ACCOUNT_MESSAGES.limit);
    if (r === 'missing') return fail('not_found', ACCOUNT_MESSAGES.notFound);
    await this.cfg.repo.addEvent(actor.user.id, a.id, 'reinstate', {}, this.now());
    await this.toServer(a, 'reinstate');
    return { ok: true as const };
  }

  /* ---------------- staff controls (owner, 2026-12-15) ----------------
   * Called by the staff panel ONLY for an executed request an admin approved. The customer id comes with the request
   * and is part of every lookup, so an account id that is not this customer's finds nothing. The customer's own rules
   * apply (leverage the type allows, no money or open trades when archiving, the active-account limit when
   * reinstating); the admin's approval stands in for "confirm it is you". Safe to run twice: a repeat changes nothing. */

  /**
   * The account as staff see it before asking: the leverage choices of its type and, if it cannot be archived now,
   * why (money, open trades). null = not this customer's account.
   */
  async staffView(userId: string, id: unknown): Promise<(AccountView & { leverageOptions: number[]; archiveBlocked: string | null }) | null> {
    const a = await this.cfg.repo.get(userId, String(id ?? ''));
    if (!a) return null;
    const type = (await this.catalog.fresh()).find(a.typeId);
    const blocked = a.status === 'active' ? await this.archiveProblem(a) : null;
    return { ...(await this.view(a)), leverageOptions: type ? type.leverageOptions.filter((l) => leverageAllowed(type, l)) : [], archiveBlocked: blocked ? blocked.message : null };
  }

  async staffSetLeverage(userId: string, id: unknown, rawLeverage: unknown, requestId: string) {
    const a = await this.cfg.repo.get(userId, String(id ?? ''));
    if (!a) return fail('not_found', ACCOUNT_MESSAGES.notFound);
    if (a.status !== 'active') return fail('archived', ACCOUNT_MESSAGES.archived);
    const leverage = Number(rawLeverage);
    const type = (await this.catalog.fresh()).find(a.typeId);
    if (!type || !leverageAllowed(type, leverage)) return fail('leverage', ACCOUNT_MESSAGES.leverage);
    if (a.leverage === leverage) return { ok: true as const, changed: false, from: a.leverage, to: leverage };
    if (!(await this.cfg.repo.setLeverage(userId, a.id, leverage))) return fail('not_found', ACCOUNT_MESSAGES.notFound);
    await this.cfg.repo.addEvent(userId, a.id, 'leverage', { from: a.leverage, to: leverage, by: 'staff', request: requestId }, this.now());
    await this.toServer(a, 'leverage', { leverage });
    return { ok: true as const, changed: true, from: a.leverage, to: leverage };
  }

  async staffArchive(userId: string, id: unknown, requestId: string) {
    const a = await this.cfg.repo.get(userId, String(id ?? ''));
    if (!a) return fail('not_found', ACCOUNT_MESSAGES.notFound);
    if (a.status === 'archived') return { ok: true as const, changed: false };
    const problem = await this.archiveProblem(a);
    if (problem) return problem;
    if (!(await this.cfg.repo.archive(userId, a.id, this.now()))) return { ok: true as const, changed: false };
    await this.cfg.repo.addEvent(userId, a.id, 'archive', { by: 'staff', request: requestId }, this.now());
    await this.toServer(a, 'archive');
    return { ok: true as const, changed: true };
  }

  async staffReinstate(userId: string, id: unknown, requestId: string) {
    const a = await this.cfg.repo.get(userId, String(id ?? ''));
    if (!a) return fail('not_found', ACCOUNT_MESSAGES.notFound);
    if (a.status === 'active') return { ok: true as const, changed: false };
    const r = await this.cfg.repo.reinstate(userId, a.id, a.kind === 'real' ? ACCOUNT_LIMITS.realActive : ACCOUNT_LIMITS.demoActive);
    if (r === 'limit') return fail('limit', ACCOUNT_MESSAGES.staffLimit);
    if (r === 'missing') return { ok: true as const, changed: false };
    await this.cfg.repo.addEvent(userId, a.id, 'reinstate', { by: 'staff', request: requestId }, this.now());
    await this.toServer(a, 'reinstate');
    return { ok: true as const, changed: true };
  }
}

/**
 * archiveBlock for the apps: open trades, pending orders or a running copy strategy on the account stop archiving it
 * (they would be left on an account nobody can open). Read only.
 */
export function openOnAccount(q: Query) {
  return async (accountId: string): Promise<string | null> => {
    const r = (await q(
      `SELECT (SELECT count(*) FROM positions WHERE trading_account_id = $1 AND status = 'open') AS trades,
              (SELECT count(*) FROM pending_orders WHERE trading_account_id = $1 AND status = 'pending') AS orders,
              (SELECT count(*) FROM strategies WHERE trading_account_id = $1 AND status = 'active') AS strategies`, [accountId]))[0] ?? {};
    if (Number(r.trades ?? 0) > 0) return 'Close the open trades on this account first.';
    if (Number(r.orders ?? 0) > 0) return 'Cancel the pending orders on this account first.';
    if (Number(r.strategies ?? 0) > 0) return 'Close the copy-trading strategy on this account first.';
    return null;
  };
}
