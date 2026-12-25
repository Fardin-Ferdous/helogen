// PostgreSQL connection pool. Real bind parameters ($1, $2…) — values never become SQL text.
import { withRetry, type Query } from '@helogen/identity';
import { withConnectRetry } from './pg-connect';

export async function createPgQuery(url: string, max = 20): Promise<Query> {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({
    connectionString: url,
    // Pages read several things at once (owner, 2026-12-13: deposit page timed out). 20 connections per app is well
    // under PostgreSQL's 100; idle ones stay open longer so a page rarely waits for a new connection.
    max,
    idleTimeoutMillis: 120_000,
    connectionTimeoutMillis: 10_000,
    statement_timeout: 5_000,
    application_name: 'helogen-client',
  });
  pool.on('error', (err: Error) => console.error('[db] idle client error', err.message));
  // Retries statements the serializable database refuses because of a race (safe: nothing changed).
  // A failed connect (the statement never ran) is tried again, a little later.
  return withRetry(withConnectRetry(async (sql, params) => (await pool.query(sql, params as unknown[])).rows as Record<string, unknown>[]));
}
