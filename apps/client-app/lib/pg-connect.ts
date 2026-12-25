// Getting a database connection can fail on a busy machine ("Connection terminated due to connection timeout",
// "timeout exceeded when trying to connect"). Then the statement never reached the database, so nothing changed and it
// is safe to try again. Only these connect failures are retried; any error from a statement that ran is passed on.
import type { Query } from '@helogen/identity';

const CONNECT_FAILED = /^(Connection terminated due to connection timeout|timeout exceeded when trying to connect|connect ECONNREFUSED|connect ETIMEDOUT)/;

export function isConnectFailure(e: unknown): boolean {
  const msg = String((e as { message?: unknown } | null)?.message ?? '');
  return CONNECT_FAILED.test(msg);
}

export function withConnectRetry(q: Query, opts: { tries?: number; baseMs?: number; wait?: (ms: number) => Promise<void> } = {}): Query {
  const tries = opts.tries ?? 3;
  const base = opts.baseMs ?? 150;
  const wait = opts.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  return async (sql, params) => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await q(sql, params);
      } catch (e) {
        if (attempt >= tries || !isConnectFailure(e)) throw e;
        await wait(base * 2 ** (attempt - 1));
      }
    }
  };
}
