/**
 * TEST-ONLY adapter: runs PgRepo's SQL against a real PostgreSQL through the psql command,
 * because no Node database driver can be downloaded in this workspace. Parameters are turned
 * into safely quoted literals. Production uses the `pg` driver with real bind parameters.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
import type { Query } from '../src/repo.ts';

function literal(v: unknown): string {
  if (v === null || v === undefined) return 'NULL';
  if (v instanceof Date) return `'${v.toISOString()}'::timestamptz`;
  if (Buffer.isBuffer(v)) return `'\\x${v.toString('hex')}'::bytea`;
  if (typeof v === 'number') { if (!Number.isFinite(v)) throw new Error('bad number'); return String(v); }
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (Array.isArray(v)) return `ARRAY[${v.map(literal).join(',')}]::text[]`;
  const s = String(v);
  if (s.includes('\u0000')) throw new Error('NUL in parameter');
  return `'${s.replace(/'/g, "''")}'`; // standard_conforming_strings=on: only quotes need doubling
}

/**
 * Wraps a statement so psql returns JSON. A statement that already starts with WITH keeps its
 * CTEs at the top level (PostgreSQL requires data-modifying CTEs there): "WITH a AS (..) STMT"
 * becomes "WITH a AS (..), r AS (STMT) SELECT ..".
 */
function wrap(sql: string): string {
  const tail = `SELECT coalesce(json_agg(r), '[]'::json) FROM r`;
  const s = sql.trim();
  if (!/^WITH\s/i.test(s)) return `WITH r AS (${s}) ${tail}`;
  let i = 4;
  for (;;) {
    const open = s.indexOf('(', i);
    if (open < 0) throw new Error('Unparsable WITH');
    let depth = 0, j = open, q = false;
    for (; j < s.length; j++) {
      const c = s[j];
      if (c === "'") q = !q;
      if (q) continue;
      if (c === '(') depth++;
      else if (c === ')' && --depth === 0) break;
    }
    const rest = s.slice(j + 1).trimStart();
    if (rest.startsWith(',')) { i = j + 1; continue; }
    return `${s.slice(0, j + 1)}, r AS (${rest}) ${tail}`;
  }
}

export function psqlQuery(conn: { host: string; port: number; user: string; db: string }): Query {
  return async (sql, params) => {
    // One pass over the original SQL, so a value that itself contains "$1" is never substituted again.
    // Quoted text in the SQL is copied as-is (a real driver never looks inside it either).
    const text = sql.replace(/'(?:[^']|'')*'|\$(\d+)/g, (m, i: string | undefined) => {
      if (i === undefined) return m;
      const idx = Number(i) - 1;
      if (idx < 0 || idx >= params.length) throw new Error(`No parameter $${i}`);
      return literal(params[idx]);
    });
    const wrapped = wrap(text);
    // Separate psql processes run at the same time, so racing-request tests really race.
    const { stdout: out } = await run('psql', ['-h', conn.host, '-p', String(conn.port), '-U', conn.user, '-d', conn.db, '-v', 'ON_ERROR_STOP=1', '-At', '-c', wrapped], { encoding: 'utf8' });
    return JSON.parse(out.trim() || '[]');
  };
}
