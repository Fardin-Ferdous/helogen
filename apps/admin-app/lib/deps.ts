// Shared per process: one database pool, one key ring, one rate-limit store. The back office needs the database.
import { FieldCipher, RedisStore, MemoryStore, type Query, type CounterStore } from '@helogen/identity';
import { env } from './env';
import { createPgQuery } from './pg';

export interface Deps { query: Query; cipher: FieldCipher; store: CounterStore }

function parseFieldKeys(raw: string): Record<string, string> {
  const keys: Record<string, string> = {};
  for (const part of raw.split(',')) {
    const [id, key] = part.trim().split(':');
    if (!id || !key || !/^k\d+$/.test(id)) throw new Error('FIELD_KEYS format is "k1:<base64>,k2:<base64>"');
    keys[id] = key;
  }
  return keys;
}

const g = globalThis as typeof globalThis & { __helogenAdminDeps?: Promise<Deps | null> };
export function deps(): Promise<Deps | null> {
  return (g.__helogenAdminDeps ??= (async () => {
    if (!env.DATABASE_URL || !env.FIELD_KEYS) return null; // no memory mode for the back office
    const u = env.REDIS_URL ? new URL(env.REDIS_URL) : null;
    return {
      query: await createPgQuery(env.DATABASE_URL),
      cipher: new FieldCipher(parseFieldKeys(env.FIELD_KEYS), env.FIELD_KEY_ID),
      store: u ? new RedisStore({ host: u.hostname, port: Number(u.port || 6379), password: decodeURIComponent(u.password) || undefined, db: Number(u.pathname.slice(1) || 0) }) : new MemoryStore(),
    };
  })());
}
