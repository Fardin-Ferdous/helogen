/** RedisStore against a tiny fake Redis: commands sent together before the first connection share ONE connection,
 *  AUTH goes first, and every reply reaches the command that asked (BUILD_LOG #130). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Socket } from 'node:net';
import { RedisStore, RateLimiter } from '../src/ratelimit.ts';

function fakeRedis(password: string) {
  const data = new Map<string, number>();
  let connections = 0;
  const server = createServer((sock: Socket) => {
    connections++;
    let authed = false; let buf = '';
    sock.on('data', (d) => {
      buf += d.toString();
      for (;;) {
        const m = /^\*(\d+)\r\n/.exec(buf); if (!m) return;
        let pos = m[0].length; const args: string[] = [];
        for (let i = 0; i < Number(m[1]); i++) {
          const l = /^\$(\d+)\r\n/.exec(buf.slice(pos)); if (!l) return;
          pos += l[0].length; const n = Number(l[1]);
          if (buf.length < pos + n + 2) return;
          args.push(buf.slice(pos, pos + n)); pos += n + 2;
        }
        buf = buf.slice(pos);
        const [c, ...a] = args;
        if (c === 'AUTH') { authed = a[0] === password; sock.write(authed ? '+OK\r\n' : '-WRONGPASS\r\n'); continue; }
        if (!authed) { sock.write('-NOAUTH\r\n'); continue; }
        if (c === 'EVAL') { const k = a[2]!; data.set(k, (data.get(k) ?? 0) + 1); sock.write(`:${data.get(k)}\r\n`); continue; }
        if (c === 'GET') { const v = data.get(a[0]!); sock.write(v === undefined ? '$-1\r\n' : `$${String(v).length}\r\n${v}\r\n`); continue; }
        sock.write('-ERR\r\n');
      }
    });
  });
  return { server, get connections() { return connections; } };
}

test('RedisStore: many commands at once on a fresh store use one connection and get their own replies', async () => {
  const f = fakeRedis('pw');
  await new Promise<void>((r) => f.server.listen(0, '127.0.0.1', r));
  const port = (f.server.address() as { port: number }).port;
  const store = new RedisStore({ host: '127.0.0.1', port, password: 'pw' });
  try {
    const counts = await Promise.all(Array.from({ length: 20 }, (_, i) => store.incr(`k${i % 2}`, 60_000)));
    assert.equal(f.connections, 1, 'one connection');
    assert.deepEqual(counts.filter((_, i) => i % 2 === 0).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const limiter = new RateLimiter(store);
    const lim = { name: 't', max: 5, windowMs: 60_000 };
    const r = await Promise.all([limiter.hit(lim, 'a'), limiter.hit(lim, 'b')]);
    assert.ok(r.every((x) => x.allowed && x.remaining === 4), JSON.stringify(r));
  } finally { store.close(); f.server.close(); }
});

test('RedisStore: with tls on, a server that does not speak TLS is refused and the password is never sent', async () => {
  let seen = '';
  const server = createServer((s) => { s.on('data', (d) => { seen += d.toString('latin1'); s.end('+OK\r\n'); }); s.on('error', () => {}); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const store = new RedisStore({ host: 'localhost', port: (server.address() as { port: number }).port, password: 'top-secret', tls: true });
  try {
    await assert.rejects(store.get('k'));
    assert.ok(!seen.includes('top-secret') && !seen.includes('AUTH'));
  } finally { store.close(); server.close(); }
});
