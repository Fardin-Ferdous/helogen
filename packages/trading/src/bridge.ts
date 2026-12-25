/**
 * MetaTrader 4/5 bridge (platform brief Step 10).
 *
 * The Helogen ledger is the master of every customer's money. An MT4/MT5 account gets a login on the MetaTrader
 * server and the server is told every change, in order, through bridge_sync:
 *  - the jobs the accounts module writes to the outbox (open, leverage, trading password, demo balance, archive,
 *    reinstate), taken in by BridgeDispatcher.intake();
 *  - every ledger posting on the account (written by a database trigger with the posting itself).
 * Each job is sent once with its id as the idempotency key, through a timeout and circuit breaker, with growing waits
 * between tries. A job the server refuses for good stops that account's queue and shows on the Bridge page, where
 * staff can try it again after fixing the cause.
 *
 * Only a sandbox bridge exists for now (no MetaTrader server; refused in production). A real bridge is one more
 * class with this interface; what MetaQuotes and the bridge vendor must provide is listed in docs/mt-bridge.md.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { Query } from '@helogen/identity';

// MetaTrader 4 removed (owner, 2026-12-13); the database refuses new MT4 accounts (migration 0056).
export type MtPlatform = 'mt5';
export type BridgeJob =
  | { type: 'account_open'; id: string; platform: MtPlatform; server: string; login: string; group: string; currency: string; leverage: number; password: string; kind: 'real' | 'demo'; demoBalanceMinor: string | null }
  | { type: 'leverage'; id: string; platform: MtPlatform; server: string; login: string; leverage: number }
  | { type: 'trading_password'; id: string; platform: MtPlatform; server: string; login: string; password: string }
  | { type: 'demo_balance'; id: string; platform: MtPlatform; server: string; login: string; minor: string }
  | { type: 'archive' | 'reinstate'; id: string; platform: MtPlatform; server: string; login: string }
  | { type: 'balance'; id: string; platform: MtPlatform; server: string; login: string; amountMinor: string; comment: string };
export type BridgeJobType = BridgeJob['type'];
export const BRIDGE_JOB_TYPES: readonly BridgeJobType[] = ['account_open', 'leverage', 'trading_password', 'demo_balance', 'archive', 'reinstate', 'balance'];

/** A refusal that trying again will not fix (bad group, login taken, not enough money on the server...). */
export class BridgePermanentError extends Error {}

export interface TradingBridge {
  /** Short id saved with each linked login (lower case). */
  readonly id: string;
  readonly label: string;
  /** Talks to a real MetaTrader server. Only live bridges may run on the production site. */
  readonly live: boolean;
  /** Must return the first answer again for a job id it has seen. `login` is set for account_open. */
  send(job: BridgeJob): Promise<{ ref: string; login?: string }>;
  /** The balance the server holds (minor units), for the reconcile check. */
  balanceOf(platform: MtPlatform, server: string, login: string): Promise<bigint>;
}

const REF = /^[A-Za-z0-9._:-]{1,100}$/;
const LOGIN = /^[1-9][0-9]{0,9}$/;
const MINOR = /^-?[0-9]{1,18}$/;
const hashPw = (pw: string) => createHash('sha256').update(pw).digest('hex').slice(0, 16);

/** Sandbox MetaTrader server in memory: keeps logins and balances, talks to nothing. Refused in production. */
export class SandboxBridge implements TradingBridge {
  readonly id = 'sandbox';
  readonly label = 'Sandbox MetaTrader (no real server)';
  readonly live = false;
  private readonly done = new Map<string, { ref: string; login?: string }>();
  /** key platform:server:login */
  readonly accounts = new Map<string, { group: string; currency: string; leverage: number; balance: bigint; enabled: boolean; pw: string }>();
  constructor(private readonly opts: { mode?: (job: BridgeJob) => 'ok' | 'down' | 'refuse' } = {}) {}
  private key(p: string, s: string, l: string) { return `${p}:${s}:${l}`; }

  async send(job: BridgeJob): Promise<{ ref: string; login?: string }> {
    const prior = this.done.get(job.id);
    if (prior) return prior;
    const mode = this.opts.mode?.(job) ?? 'ok';
    if (mode === 'down') throw new Error('sandbox MetaTrader server is not answering');
    if (mode === 'refuse') throw new BridgePermanentError('sandbox MetaTrader server refused the request');
    const k = this.key(job.platform, job.server, job.login);
    const a = this.accounts.get(k);
    if (job.type === 'account_open') {
      if (a) throw new BridgePermanentError('this login is taken on the server');
      this.accounts.set(k, { group: job.group, currency: job.currency, leverage: job.leverage, balance: job.demoBalanceMinor ? BigInt(job.demoBalanceMinor) : 0n, enabled: true, pw: hashPw(job.password) });
    } else {
      if (!a) throw new BridgePermanentError('no such login on the server');
      if (job.type === 'leverage') a.leverage = job.leverage;
      else if (job.type === 'trading_password') a.pw = hashPw(job.password);
      else if (job.type === 'demo_balance') a.balance = BigInt(job.minor);
      else if (job.type === 'archive') a.enabled = false;
      else if (job.type === 'reinstate') a.enabled = true;
      else if (job.type === 'balance') {
        const next = a.balance + BigInt(job.amountMinor);
        if (next < 0n) throw new BridgePermanentError('not enough money on the server account');
        a.balance = next;
      }
    }
    const r = { ref: `sbx-${job.id}`, ...(job.type === 'account_open' ? { login: job.login } : {}) };
    this.done.set(job.id, r);
    return r;
  }

  async balanceOf(platform: MtPlatform, server: string, login: string): Promise<bigint> {
    const a = this.accounts.get(this.key(platform, server, login));
    if (!a) throw new BridgePermanentError('no such login on the server');
    return a.balance;
  }
  /** The sandbox forgets everything when the worker restarts: take back the linked logins and the money sent there. */
  async restore(q: Query): Promise<number> {
    const rows = await q(`SELECT b.platform, b.server, b.login, t.type_id, t.currency, t.leverage,
        coalesce((SELECT sum(amount_minor) FROM bridge_sync s WHERE s.trading_account_id = b.trading_account_id AND s.kind = 'balance' AND s.status = 'done'), 0)::text AS sent
      FROM bridge_accounts b JOIN trading_accounts t ON t.id = b.trading_account_id WHERE b.status = 'active'`, []);
    for (const r of rows) this.accounts.set(this.key(String(r.platform), String(r.server), String(r.login)), { group: String(r.type_id), currency: String(r.currency), leverage: Number(r.leverage), balance: BigInt(String(r.sent)), enabled: true, pw: '' });
    return rows.length;
  }
  /** For tests: was this the password the server got? */
  passwordIs(platform: MtPlatform, server: string, login: string, pw: string) { return this.accounts.get(this.key(platform, server, login))?.pw === hashPw(pw); }
}

export interface BridgeRunResult { done: number; failed: number; retry: number }

const cleanMsg = (e: unknown) => (e instanceof Error ? e.message : 'bridge call failed').replace(/[^\x20-\x7e]/g, ' ').slice(0, 200);

export class BridgeDispatcher {
  constructor(private readonly cfg: {
    query: Query; bridge: TradingBridge; production: boolean;
    /** Timeout + circuit breaker around each call (e.g. CircuitBreaker from @helogen/accounts). */
    breaker: { call<T>(fn: () => Promise<T>): Promise<T> };
    /** Opens a trading password the accounts module sealed for this account; null if it cannot. */
    unseal(sealed: string, accountId: string): string | null;
    /** Tries for a job the server does not answer, before it is marked failed (waits grow to 5 minutes). */
    maxAttempts?: number;
  }) {
    if (cfg.production && !cfg.bridge.live) throw new Error(`${cfg.bridge.label} cannot run on the production site`);
  }

  /** Takes the trading-server jobs out of the outbox: MT4/MT5 ones into bridge_sync, Helogen Terminal ones are done. */
  async intake(limit = 200, only: string[] | null = null): Promise<number> {
    // An MT account with no open job at all (made before the bridge, or its job was lost) gets one, without a password:
    // the server sets a random one and the customer chooses their own with "Change trading password".
    await this.cfg.query(
      `INSERT INTO outbox (kind, dedupe_key, payload)
       SELECT 'trading', 'bridge-open:' || b.trading_account_id, jsonb_build_object('type', 'account_open', 'accountId', b.trading_account_id::text, 'repair', true)
       FROM bridge_accounts b JOIN trading_accounts t ON t.id = b.trading_account_id
       WHERE b.status = 'pending' AND t.status = 'active' AND ($1::uuid[] IS NULL OR b.trading_account_id = ANY($1::uuid[]))
         AND NOT EXISTS (SELECT 1 FROM bridge_sync s WHERE s.trading_account_id = b.trading_account_id AND s.kind = 'account_open')
         AND NOT EXISTS (SELECT 1 FROM outbox o WHERE o.kind = 'trading' AND o.sent_at IS NULL AND o.payload->>'accountId' = b.trading_account_id::text AND o.payload->>'type' = 'account_open')
       ON CONFLICT (dedupe_key) DO NOTHING`, [only]);
    const rows = await this.cfg.query(
      `WITH j AS (
         SELECT o.id, o.payload->>'type' AS type, o.created_at, t.id AS ta, (b.trading_account_id IS NOT NULL) AS bridged
         FROM outbox o JOIN trading_accounts t ON t.id::text = o.payload->>'accountId'
         LEFT JOIN bridge_accounts b ON b.trading_account_id = t.id
         WHERE o.kind = 'trading' AND o.sent_at IS NULL AND ($3::uuid[] IS NULL OR t.id = ANY($3::uuid[])) ORDER BY o.id LIMIT $1 FOR UPDATE OF o SKIP LOCKED),
       ins AS (
         INSERT INTO bridge_sync (trading_account_id, kind, outbox_id, source_at)
         SELECT ta, type, id, created_at FROM j WHERE bridged AND type = ANY($2::text[]) AND type <> 'balance' ORDER BY id
         ON CONFLICT (outbox_id) DO NOTHING RETURNING 1)
       UPDATE outbox o SET sent_at = now(), payload = CASE WHEN j.bridged THEN o.payload ELSE o.payload - 'passwordSealed' END FROM j
       WHERE o.id = j.id AND (NOT j.bridged OR (j.type = ANY($2::text[]) AND j.type <> 'balance')) RETURNING o.id`,
      [limit, BRIDGE_JOB_TYPES, only]);
    return rows.length;
  }

  /** Sends due jobs once, oldest first per account. Safe to run in several workers at the same time. */
  async run(limit = 50, only: string[] | null = null): Promise<BridgeRunResult> {
    const q = this.cfg.query;
    const out: BridgeRunResult = { done: 0, failed: 0, retry: 0 };
    const rows = await q(
      `SELECT s.id, s.trading_account_id, s.kind, s.amount_minor, s.note, s.attempts, s.outbox_id, o.payload,
              b.login, b.status AS bstatus, b.platform, b.server, t.number, t.type_id, t.currency, t.leverage, t.kind AS akind
       FROM bridge_sync s JOIN bridge_accounts b ON b.trading_account_id = s.trading_account_id
       JOIN trading_accounts t ON t.id = s.trading_account_id LEFT JOIN outbox o ON o.id = s.outbox_id
       WHERE s.status = 'pending' AND s.next_try_at <= now() AND ($2::uuid[] IS NULL OR s.trading_account_id = ANY($2::uuid[]))
         AND (b.status = 'active' OR EXISTS (SELECT 1 FROM bridge_sync x WHERE x.trading_account_id = s.trading_account_id AND x.kind = 'account_open'
                                               AND x.status = 'pending' AND (x.source_at, x.id) <= (s.source_at, s.id)))
         AND NOT EXISTS (SELECT 1 FROM bridge_sync e WHERE e.trading_account_id = s.trading_account_id AND (e.source_at, e.id) < (s.source_at, s.id)
                           AND (e.status = 'failed' OR (e.status = 'pending' AND e.next_try_at > now())))
       ORDER BY s.source_at, s.id LIMIT $1`, [limit, only]);
    // One account's jobs go strictly in order: once one is not done, the rest of that account waits for the next run.
    const blocked = new Set<string>();
    const logins = new Map<string, string>();
    for (const r of rows) {
      const id = String(r.id);
      const acct = String(r.trading_account_id);
      if (blocked.has(acct)) continue;
      blocked.add(acct); // cleared below only when this job is done
      if (logins.has(acct)) r.login = logins.get(acct);
      if (r.kind !== 'account_open' && !r.login) continue; // its open job did not succeed in this run
      let job: BridgeJob;
      try { job = this.toJob(r); } catch (e) {
        if (await this.finish(id, 'failed', null, Number(r.attempts) + 1, cleanMsg(e), r)) out.failed++;
        continue;
      }
      try {
        const res = await this.cfg.breaker.call(() => this.cfg.bridge.send(job));
        if (!REF.test(res.ref) || (job.type === 'account_open' && !LOGIN.test(String(res.login ?? '')))) throw new Error('the bridge answered with an unreadable result');
        if (job.type === 'account_open') {
          const linked = await q(`UPDATE bridge_accounts SET login = $2, status = 'active', provider = $3, linked_at = now() WHERE trading_account_id = $1 AND login IS NULL RETURNING 1`,
            [String(r.trading_account_id), res.login, this.cfg.bridge.id]);
          if (!linked.length) throw new BridgePermanentError('this account already has a login');
        }
        if (job.type === 'account_open') logins.set(acct, String(res.login));
        if (await this.finish(id, 'done', res.ref, Number(r.attempts) + 1, null, r)) { out.done++; blocked.delete(acct); }
      } catch (e) {
        const attempts = Number(r.attempts) + 1;
        const permanent = e instanceof BridgePermanentError || (e as { code?: string }).code === '23505';
        if (permanent || attempts >= (this.cfg.maxAttempts ?? 30)) {
          if (await this.finish(id, 'failed', null, attempts, cleanMsg(e), r)) out.failed++;
        } else {
          await q(`UPDATE bridge_sync SET attempts = $2, last_error = $3, next_try_at = now() + make_interval(secs => $4) WHERE id = $1 AND status = 'pending'`,
            [id, attempts, cleanMsg(e), Math.min(300, 2 ** attempts)]);
          out.retry++;
        }
      }
    }
    return out;
  }

  private toJob(r: Record<string, unknown>): BridgeJob {
    const base = { id: `hb-${String(r.id)}`, platform: r.platform as MtPlatform, server: String(r.server), login: r.login ? String(r.login) : String(r.number) };
    const p = (r.payload ?? {}) as Record<string, unknown>;
    const accountId = String(r.trading_account_id);
    const password = (need: boolean) => {
      const pw = typeof p.passwordSealed === 'string' ? this.cfg.unseal(p.passwordSealed, accountId) : null;
      if (pw) return pw;
      if (need) throw new BridgePermanentError('the trading password could not be read; the customer must set a new one');
      return randomBytes(18).toString('base64url'); // the customer sets their own with "Change trading password"
    };
    const leverage = (v: unknown) => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 4000) throw new BridgePermanentError('leverage out of range'); return n; };
    switch (r.kind) {
      case 'account_open':
        return { ...base, type: 'account_open', login: String(r.number), group: String(r.type_id), currency: String(r.currency), leverage: leverage(r.leverage), password: password(false),
          kind: r.akind === 'demo' ? 'demo' : 'real', demoBalanceMinor: r.akind === 'demo' && typeof p.demoBalanceMinor === 'string' && MINOR.test(p.demoBalanceMinor) ? p.demoBalanceMinor : null };
      case 'leverage': return { ...base, type: 'leverage', leverage: leverage(p.leverage) };
      case 'trading_password': return { ...base, type: 'trading_password', password: password(true) };
      case 'demo_balance':
        if (typeof p.minor !== 'string' || !/^[0-9]{1,18}$/.test(p.minor)) throw new BridgePermanentError('demo balance unreadable');
        return { ...base, type: 'demo_balance', minor: p.minor };
      case 'archive': case 'reinstate': return { ...base, type: r.kind };
      case 'balance': return { ...base, type: 'balance', amountMinor: String(r.amount_minor), comment: `Helogen ${String(r.note)}`.slice(0, 31) };
      default: throw new BridgePermanentError('unknown job');
    }
  }

  private async finish(id: string, status: 'done' | 'failed', ref: string | null, attempts: number, err: string | null, r: Record<string, unknown>): Promise<boolean> {
    const rows = await this.cfg.query(
      `UPDATE bridge_sync SET status = $2, mt_ref = $3, attempts = $4, last_error = $5, done_at = now() WHERE id = $1 AND status = 'pending' RETURNING id`,
      [id, status, ref, attempts, err]);
    // The sealed trading password is not needed once the job is over: remove it from the outbox.
    if (rows.length && r.outbox_id && (r.payload as Record<string, unknown> | null)?.passwordSealed) {
      await this.cfg.query(`UPDATE outbox SET payload = payload - 'passwordSealed' WHERE id = $1`, [String(r.outbox_id)]);
    }
    return rows.length > 0;
  }

  /** Staff "Try again" on a failed job. */
  retry(jobId: string, staffId: string): Promise<boolean> { return retryBridgeJob(this.cfg.query, jobId, staffId); }

  /** Compares the server balance of linked real accounts with the money the ledger has sent there. */
  async reconcile(limit = 500, only: string[] | null = null): Promise<{ checked: number; mismatches: { accountNumber: string; login: string; server: bigint; sent: bigint; error?: string }[] }> {
    const rows = await this.cfg.query(
      `SELECT t.number, b.login, b.platform, b.server, coalesce((SELECT sum(amount_minor) FROM bridge_sync s WHERE s.trading_account_id = b.trading_account_id AND s.kind = 'balance' AND s.status = 'done'), 0)::text AS sent
       FROM bridge_accounts b JOIN trading_accounts t ON t.id = b.trading_account_id
       WHERE b.status = 'active' AND t.kind = 'real' AND ($2::uuid[] IS NULL OR b.trading_account_id = ANY($2::uuid[])) ORDER BY b.linked_at LIMIT $1`, [limit, only]);
    const mismatches: { accountNumber: string; login: string; server: bigint; sent: bigint; error?: string }[] = [];
    for (const r of rows) {
      const sent = BigInt(String(r.sent));
      try {
        const server = await this.cfg.breaker.call(() => this.cfg.bridge.balanceOf(r.platform as MtPlatform, String(r.server), String(r.login)));
        if (server !== sent) mismatches.push({ accountNumber: String(r.number), login: String(r.login), server, sent });
      } catch (e) { mismatches.push({ accountNumber: String(r.number), login: String(r.login), server: 0n, sent, error: cleanMsg(e) }); }
    }
    return { checked: rows.length, mismatches };
  }
}

/** Staff "Try again" on a failed job (the admin action checks the permission and audits it). */
export async function retryBridgeJob(q: Query, jobId: string, staffId: string): Promise<boolean> {
  if (!/^[1-9][0-9]{0,17}$/.test(jobId)) return false;
  const rows = await q(
    `UPDATE bridge_sync SET status = 'pending', attempts = 0, last_error = NULL, next_try_at = now(), done_at = NULL, retried_by = $2 WHERE id = $1 AND status = 'failed' RETURNING id`,
    [jobId, staffId]);
  return rows.length > 0;
}

/** Numbers and problem rows for the staff Bridge page. Ledger balance vs money already sent to the server. */
export async function bridgeOverview(q: Query, limit = 50) {
  const [counts, accounts, failed] = await Promise.all([
    q(`SELECT
         (SELECT count(*) FROM bridge_accounts)::int AS accounts,
         (SELECT count(*) FROM bridge_accounts WHERE status = 'active')::int AS linked,
         (SELECT count(*) FROM bridge_sync WHERE status = 'pending')::int AS pending,
         (SELECT count(*) FROM bridge_sync WHERE status = 'done')::int AS done,
         (SELECT count(*) FROM bridge_sync WHERE status = 'failed')::int AS failed,
         (SELECT min(source_at) FROM bridge_sync WHERE status = 'pending') AS oldest`, []),
    q(`SELECT t.number, t.kind, b.platform, b.server, b.login, b.status, b.linked_at,
              count(s.*) FILTER (WHERE s.status = 'pending')::int AS pending, count(s.*) FILTER (WHERE s.status = 'failed')::int AS failed,
              max(s.last_error) FILTER (WHERE s.status <> 'done') AS last_error,
              coalesce(sum(s.amount_minor) FILTER (WHERE s.kind = 'balance' AND s.status = 'done'), 0)::text AS sent,
              (SELECT lb.balance::text FROM ledger_accounts la JOIN ledger_balances lb ON lb.account_id = la.id WHERE la.trading_account_id = b.trading_account_id AND la.kind = 'trading') AS ledger,
              t.currency
       FROM bridge_accounts b JOIN trading_accounts t ON t.id = b.trading_account_id LEFT JOIN bridge_sync s ON s.trading_account_id = b.trading_account_id
       GROUP BY t.number, t.kind, b.platform, b.server, b.login, b.status, b.linked_at, b.trading_account_id, t.currency, b.created_at
       ORDER BY (count(s.*) FILTER (WHERE s.status = 'failed')) DESC, (b.status = 'active'), b.created_at DESC LIMIT $1`, [limit]),
    q(`SELECT s.id, s.kind, s.amount_minor::text AS amount, s.note, s.attempts, s.last_error, s.done_at, t.number, t.currency
       FROM bridge_sync s JOIN trading_accounts t ON t.id = s.trading_account_id WHERE s.status = 'failed' ORDER BY s.done_at DESC LIMIT $1`, [limit]),
  ]);
  const c = counts[0] ?? {};
  return {
    accounts: Number(c.accounts ?? 0), linked: Number(c.linked ?? 0), pending: Number(c.pending ?? 0), done: Number(c.done ?? 0), failed: Number(c.failed ?? 0),
    oldestPending: c.oldest ? new Date(String(c.oldest)) : null,
    rows: accounts.map((r) => ({
      number: String(r.number), kind: String(r.kind), platform: String(r.platform), server: String(r.server), login: r.login ? String(r.login) : null, linked: r.status === 'active',
      pending: Number(r.pending), failed: Number(r.failed), lastError: r.last_error ? String(r.last_error) : null, currency: String(r.currency),
      sentMinor: BigInt(String(r.sent)), ledgerMinor: r.ledger === null || r.ledger === undefined ? null : BigInt(String(r.ledger)),
    })),
    failedJobs: failed.map((r) => ({
      id: String(r.id), kind: String(r.kind), amountMinor: r.amount ? BigInt(String(r.amount)) : null, note: String(r.note), attempts: Number(r.attempts),
      lastError: r.last_error ? String(r.last_error) : null, at: r.done_at ? new Date(String(r.done_at)) : null, number: String(r.number), currency: String(r.currency),
    })),
  };
}
