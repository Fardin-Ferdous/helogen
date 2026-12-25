/**
 * The database runs in SERIALIZABLE mode (safest for money). In that mode PostgreSQL may refuse
 * one of two racing statements with "could not serialize" (40001) or a deadlock (40P01).
 * Each of our statements runs on its own, and a refused statement changes nothing, so it is safe
 * to simply run it again. This wrapper does that, a few times, with a short random wait.
 */
import type { Query } from './repo.ts';

const RETRYABLE = /could not serialize|deadlock detected|40001|40P01/;

export function isRetryable(e: unknown): boolean {
  const err = e as { code?: string; message?: string } | null;
  return err?.code === '40001' || err?.code === '40P01' || RETRYABLE.test(String(err?.message ?? e));
}

export function withRetry(q: Query, opts: { tries?: number; baseMs?: number } = {}): Query {
  const tries = opts.tries ?? 6;
  const base = opts.baseMs ?? 5;
  return async (sql, params) => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await q(sql, params);
      } catch (e) {
        if (attempt >= tries || !isRetryable(e)) throw e;
        await new Promise((r) => setTimeout(r, base * 2 ** (attempt - 1) + Math.random() * base * 4));
      }
    }
  };
}
