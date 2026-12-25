// PostgreSQL connection pool. Real bind parameters ($1, $2…) — values never become SQL text.
import { withRetry, type Query } from '@helogen/identity';

export async function createPgQuery(url: string): Promise<Query> {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({
    connectionString: url,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 5_000,
    application_name: 'helogen-admin',
  });
  pool.on('error', (err: Error) => console.error('[db] idle client error', err.message));
  // Retries statements the serializable database refuses because of a race (safe: nothing changed).
  return withRetry(async (sql, params) => (await pool.query(sql, params as unknown[])).rows as Record<string, unknown>[]);
}
