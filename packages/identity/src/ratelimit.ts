/**
 * Sliding-window rate limits (two fixed windows, weighted). Shared across servers via Redis;
 * an in-memory store is used for tests and single-process development.
 */
import { createConnection, type Socket } from 'node:net';
import { connect as tlsConnect } from 'node:tls';

export interface CounterStore {
  /** Atomically add 1 to `key` (creating it with a TTL) and return the new count. */
  incr(key: string, ttlMs: number): Promise<number>;
  get(key: string): Promise<number>;
  reset(key: string): Promise<void>;
}

export class MemoryStore implements CounterStore {
  private readonly m = new Map<string, { n: number; exp: number }>();
  constructor(private readonly now: () => number = Date.now) {}
  private live(key: string) {
    const v = this.m.get(key);
    if (v && v.exp <= this.now()) { this.m.delete(key); return undefined; }
    return v;
  }
  async incr(key: string, ttlMs: number) {
    const v = this.live(key);
    if (v) { v.n++; return v.n; }
    this.m.set(key, { n: 1, exp: this.now() + ttlMs });
    if (this.m.size > 100_000) this.sweep();
    return 1;
  }
  async get(key: string) { return this.live(key)?.n ?? 0; }
  async reset(key: string) { this.m.delete(key); }
  private sweep() { for (const k of this.m.keys()) this.live(k); }
}

export interface Limit { name: string; max: number; windowMs: number }
export interface LimitResult { allowed: boolean; remaining: number; retryAfterMs: number }

export class RateLimiter {
  constructor(private readonly store: CounterStore, private readonly now: () => number = Date.now) {}

  /** Records a hit and says whether it is within the limit. */
  async hit(limit: Limit, subject: string): Promise<LimitResult> {
    const t = this.now();
    const win = Math.floor(t / limit.windowMs);
    const elapsed = (t % limit.windowMs) / limit.windowMs;
    const cur = `rl:${limit.name}:${subject}:${win}`;
    const prev = `rl:${limit.name}:${subject}:${win - 1}`;
    const [count, before] = await Promise.all([this.store.incr(cur, limit.windowMs * 2), this.store.get(prev)]);
    const weighted = before * (1 - elapsed) + count;
    const allowed = weighted <= limit.max;
    return {
      allowed,
      remaining: Math.max(0, Math.floor(limit.max - weighted)),
      retryAfterMs: allowed ? 0 : Math.ceil(limit.windowMs * (1 - elapsed)),
    };
  }

  /** Peek without counting. */
  async isBlocked(limit: Limit, subject: string): Promise<boolean> {
    const t = this.now();
    const win = Math.floor(t / limit.windowMs);
    const elapsed = (t % limit.windowMs) / limit.windowMs;
    const [count, before] = await Promise.all([
      this.store.get(`rl:${limit.name}:${subject}:${win}`),
      this.store.get(`rl:${limit.name}:${subject}:${win - 1}`),
    ]);
    return before * (1 - elapsed) + count >= limit.max;
  }

  async clear(limit: Limit, subject: string): Promise<void> {
    const win = Math.floor(this.now() / limit.windowMs);
    await Promise.all([this.store.reset(`rl:${limit.name}:${subject}:${win}`), this.store.reset(`rl:${limit.name}:${subject}:${win - 1}`)]);
  }
}

/** The limits used by sign-in (tuned in config; these are safe defaults). */
export const LIMITS = {
  loginPerIp: { name: 'login-ip', max: 30, windowMs: 15 * 60_000 },
  loginPerAccount: { name: 'login-acct', max: 5, windowMs: 15 * 60_000 },
  mfaPerChallenge: { name: 'mfa', max: 5, windowMs: 5 * 60_000 },
  signupPerIp: { name: 'signup-ip', max: 10, windowMs: 60 * 60_000 },
  resetPerAccount: { name: 'reset-acct', max: 3, windowMs: 60 * 60_000 },
  resetPerIp: { name: 'reset-ip', max: 20, windowMs: 60 * 60_000 },
  passkeyOptionsPerIp: { name: 'pk-opt-ip', max: 60, windowMs: 15 * 60_000 },
} satisfies Record<string, Limit>;

/* ------------------------------------------------------------------ */
/* Minimal Redis client (RESP2) — only what the counters need          */
/* ------------------------------------------------------------------ */
type Reply = string | number | null | Reply[] | Error;

export class RedisStore implements CounterStore {
  private sock?: Socket;
  private buf = Buffer.alloc(0);
  private queue: { resolve: (r: Reply) => void; reject: (e: Error) => void }[] = [];

  constructor(private readonly opts: { host: string; port: number; password?: string; db?: number; timeoutMs?: number; tls?: boolean }) {}

  private connecting: Promise<Socket> | null = null;
  /** One connection at a time: commands sent together before the first connect share it (they used to open one
   *  socket each, and the replies then went to the wrong command — BUILD_LOG #130). */
  private connect(): Promise<Socket> {
    if (this.sock && !this.sock.destroyed) return Promise.resolve(this.sock);
    return (this.connecting ??= this.open().finally(() => { this.connecting = null; }));
  }
  private async open(): Promise<Socket> {
    // rediss://: the server's certificate and host name are always checked; there is no fall back to plain text.
    const sock: Socket = this.opts.tls
      ? tlsConnect({ host: this.opts.host, port: this.opts.port, servername: this.opts.host })
      : createConnection({ host: this.opts.host, port: this.opts.port });
    sock.setTimeout(this.opts.timeoutMs ?? 2000, () => sock.destroy(new Error('Redis timeout')));
    sock.on('data', (d) => this.onData(typeof d === 'string' ? Buffer.from(d) : d));
    const fail = (e: Error) => { for (const q of this.queue.splice(0)) q.reject(e); };
    sock.on('error', fail);
    sock.on('close', () => fail(new Error('Redis connection closed')));
    await new Promise<void>((res, rej) => { sock.once(this.opts.tls ? 'secureConnect' : 'connect', res); sock.once('error', rej); });
    this.sock = sock;
    if (this.opts.password) await this.send(sock, ['AUTH', this.opts.password]);
    if (this.opts.db) await this.send(sock, ['SELECT', String(this.opts.db)]);
    return sock;
  }

  private onData(d: Buffer) {
    this.buf = Buffer.concat([this.buf, d]);
    for (;;) {
      const r = parseReply(this.buf, 0);
      if (!r) return;
      this.buf = this.buf.subarray(r.end);
      const q = this.queue.shift();
      if (!q) continue;
      if (r.value instanceof Error) q.reject(r.value); else q.resolve(r.value);
    }
  }

  async cmd(...args: string[]): Promise<Reply> {
    return this.send(await this.connect(), args);
  }
  private send(sock: Socket, args: string[]): Promise<Reply> {
    const payload = `*${args.length}\r\n` + args.map((a) => `$${Buffer.byteLength(a)}\r\n${a}\r\n`).join('');
    return new Promise((resolve, reject) => {
      this.queue.push({ resolve, reject });
      sock.write(payload);
    });
  }

  // INCR and set expiry atomically in one round trip
  private static INCR_LUA = "local n = redis.call('INCR', KEYS[1]); if n == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end; return n";
  async incr(key: string, ttlMs: number) { return Number(await this.cmd('EVAL', RedisStore.INCR_LUA, '1', key, String(ttlMs))); }
  async get(key: string) { const v = await this.cmd('GET', key); return v === null ? 0 : Number(v); }
  async reset(key: string) { await this.cmd('DEL', key); }
  close() { this.sock?.end(); }
}

function parseReply(b: Buffer, start: number): { value: Reply; end: number } | null {
  const nl = b.indexOf('\r\n', start);
  if (nl < 0) return null;
  const type = String.fromCharCode(b[start]!);
  const line = b.toString('utf8', start + 1, nl);
  const after = nl + 2;
  switch (type) {
    case '+': return { value: line, end: after };
    case '-': return { value: new Error(line), end: after };
    case ':': return { value: Number(line), end: after };
    case '$': {
      const n = Number(line);
      if (n < 0) return { value: null, end: after };
      if (b.length < after + n + 2) return null;
      return { value: b.toString('utf8', after, after + n), end: after + n + 2 };
    }
    case '*': {
      const n = Number(line);
      if (n < 0) return { value: null, end: after };
      const arr: Reply[] = [];
      let p = after;
      for (let i = 0; i < n; i++) { const r = parseReply(b, p); if (!r) return null; arr.push(r.value); p = r.end; }
      return { value: arr, end: p };
    }
    default: throw new Error(`Bad RESP type ${type}`);
  }
}
