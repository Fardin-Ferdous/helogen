/**
 * Things every service shares, built once per server process:
 * one database pool, one encryption key ring, one rate-limit store.
 */
import { randomBytes } from 'node:crypto';
import { FieldCipher, RedisStore, MemoryStore, type Query, type CounterStore } from '@helogen/identity';
import { env } from './env';
import { createPgQuery } from './pg';

function parseFieldKeys(raw: string): Record<string, string> {
  const keys: Record<string, string> = {};
  for (const part of raw.split(',')) {
    const [id, key] = part.trim().split(':');
    if (!id || !key || !/^k\d+$/.test(id)) throw new Error('FIELD_KEYS format is "k1:<base64>,k2:<base64>"');
    keys[id] = key;
  }
  return keys;
}

function redisFromUrl(url: string): RedisStore {
  const u = new URL(url);
  if (u.protocol === 'rediss:') throw new Error('rediss:// needs a TLS client; use a local TLS proxy or plain redis:// on a private network');
  return new RedisStore({ host: u.hostname, port: Number(u.port || 6379), password: decodeURIComponent(u.password) || undefined, db: Number(u.pathname.slice(1) || 0) });
}

export interface Deps { query: Query | null; cipher: FieldCipher; store: CounterStore }

async function build(): Promise<Deps> {
  const query = env.DATABASE_URL ? await createPgQuery(env.DATABASE_URL) : null;
  if (!query) console.warn('[deps] DATABASE_URL not set: using MEMORY storage. Everything vanishes on restart. Local development only.');
  const keys = env.FIELD_KEYS ? parseFieldKeys(env.FIELD_KEYS) : { k1: randomBytes(32).toString('base64') };
  return {
    query,
    cipher: new FieldCipher(keys, env.FIELD_KEYS ? env.FIELD_KEY_ID : 'k1'),
    store: env.REDIS_URL ? redisFromUrl(env.REDIS_URL) : new MemoryStore(),
  };
}

const g = globalThis as typeof globalThis & { __helogenDeps?: Promise<Deps> };
export function deps(): Promise<Deps> {
  return (g.__helogenDeps ??= build());
}
