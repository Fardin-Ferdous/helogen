/**
 * One set of storage rules, run against both MemoryRepo and PgRepo (real PostgreSQL 16).
 * PostgreSQL runs when either is set (otherwise only memory runs):
 *  - PG_TEST_URL=postgres://user:pass@host:port/db   uses the real `pg` driver (installed with the client app)
 *  - PG_TEST=host:port:user                         uses the psql command (CI / no driver)
 * A throwaway database is created for the run and dropped afterwards.
 */
import { test, describe, before, after } from 'node:test';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { MemoryRepo, PgRepo, type IdentityRepo, type Query } from '../src/repo.ts';
import { PgCustomerSecurityStore, type CustomerSecurityStore } from '../src/customer-security.ts';
import { withRetry } from '../src/retry.ts';
import { psqlQuery } from './psql-query.ts';

/** The full repository, the staff panel's narrow store on the same data, and a way to read a queued email back. */
interface Target { repo: IdentityRepo; store: CustomerSecurityStore; peekEmail: (key: string) => Promise<Record<string, unknown> | null> }
const onPg = (q: Query): Target => ({
  repo: new PgRepo(q), store: new PgCustomerSecurityStore(q),
  peekEmail: async (key) => { const r = (await q(`SELECT payload FROM outbox WHERE dedupe_key = $1`, [key]))[0]; return r ? (typeof r.payload === 'string' ? JSON.parse(r.payload) : r.payload) as Record<string, unknown> : null; },
});
const targets: { name: string; make: () => Promise<Target> }[] = [{
  name: 'memory',
  make: async () => { const m = new MemoryRepo(); return { repo: m, store: m, peekEmail: async (key) => m.outbox.get(key) ?? null }; },
}];
const pg = process.env.PG_TEST;
if (pg) {
  const [host, port, user] = pg.split(':') as [string, string, string];
  targets.push({
    name: 'postgres',
    make: async () => {
      const db = `contract_${Date.now()}_${randomBytes(3).toString('hex')}`;
      const base = ['-h', host, '-p', port, '-U', user, '-v', 'ON_ERROR_STOP=1', '-q'];
      execFileSync('psql', [...base, '-d', 'postgres', '-c', `CREATE DATABASE ${db}`]);
      execFileSync('psql', [...base, '-d', 'postgres', '-c', `ALTER DATABASE ${db} SET default_transaction_isolation = 'serializable'`]);
      for (const m of ['0001_identity.sql', '0010_google.sql']) execFileSync('psql', [...base, '-d', db, '-f', fileURLToPath(new URL(`../../../db/migrations/${m}`, import.meta.url))]);
      return onPg(withRetry(psqlQuery({ host, port: Number(port), user, db })));
    },
  });
}

const pgUrl = process.env.PG_TEST_URL;
const cleanups: (() => Promise<void>)[] = [];
if (pgUrl) {
  targets.push({
    name: 'postgres (pg driver)',
    make: async () => {
      const req = createRequire(new URL('../../../apps/client-app/package.json', import.meta.url));
      type Pool = { query(s: string, p?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>; end(): Promise<void> };
      const pg = req('pg') as { Pool: new (o: { connectionString: string; max?: number }) => Pool };
      const db = `contract_${Date.now()}_${randomBytes(3).toString('hex')}`;
      const admin = new pg.Pool({ connectionString: pgUrl, max: 1 });
      await admin.query(`CREATE DATABASE ${db}`);
      const u = new URL(pgUrl); u.pathname = `/${db}`;
      const pool = new pg.Pool({ connectionString: u.toString(), max: 4 });
      for (const m of ['0001_identity.sql', '0010_google.sql']) await pool.query(readFileSync(new URL(`../../../db/migrations/${m}`, import.meta.url), 'utf8'));
      cleanups.push(async () => { await pool.end(); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); });
      return onPg(withRetry(async (sql, params) => (await pool.query(sql, params)).rows));
    },
  });
}
after(async () => { for (const c of cleanups) await c(); });

const T0 = new Date('2026-12-07T10:00:00Z');
const plus = (ms: number) => new Date(T0.getTime() + ms);
const h = () => randomBytes(32).toString('hex');
const newUser = (repo: IdentityRepo, email = `u${randomBytes(4).toString('hex')}@example.com`) =>
  repo.createUser({ email, country: 'BD', locale: 'en', passwordHash: 'scrypt$1$test', partnerCode: null, termsAcceptedAt: T0 });

for (const target of targets) {
  describe(`repo contract: ${target.name}`, () => {
    let repo: IdentityRepo;
    let store: CustomerSecurityStore;
    let peekEmail: Target['peekEmail'];
    before(async () => { ({ repo, store, peekEmail } = await target.make()); });

    test('users: create, unique email, find, verify once', async () => {
      const u = (await newUser(repo, 'sadia@example.com'))!;
      assert.ok(u.id);
      assert.equal(await newUser(repo, 'sadia@example.com'), null, 'duplicate email refused');
      assert.equal((await repo.findUserByEmail('sadia@example.com'))!.id, u.id);
      assert.equal(await repo.findUserById(randomUUID()), null);
      await repo.markEmailVerified(u.id, T0);
      await repo.markEmailVerified(u.id, plus(1000));
      assert.equal((await repo.findUserById(u.id))!.emailVerifiedAt!.getTime(), T0.getTime(), 'first verification time kept');
    });

    test('sessions: create, find by hash, touch, revoke all except one', async () => {
      const u = (await newUser(repo))!;
      const mk = (hash: string) => repo.createSession({ userId: u.id, tokenHash: hash, level: 'full', idleExpiresAt: plus(30 * 60_000), expiresAt: plus(12 * 3600_000), ip: '203.0.113.7', userAgent: 'test', now: T0 });
      const a = await mk(h()); const b = await mk(h()); await mk(h());
      assert.equal((await repo.findSessionByTokenHash(a.tokenHash))!.id, a.id);
      assert.equal((await repo.findSessionByTokenHash(a.tokenHash))!.ip, '203.0.113.7');
      await repo.touchSession(a.id, plus(60_000), plus(31 * 60_000));
      assert.equal((await repo.findSessionByTokenHash(a.tokenHash))!.lastSeenAt.getTime(), plus(60_000).getTime());
      assert.equal(await repo.revokeAllSessions(u.id, plus(1), b.id), 2);
      const active = await repo.listActiveSessions(u.id, plus(2));
      assert.deepEqual(active.map((s) => s.id), [b.id]);
    });

    test('one-time tokens are single use, expire, and count attempts', async () => {
      const u = (await newUser(repo))!;
      const hash = h();
      await repo.createToken({ userId: u.id, purpose: 'reset_password', tokenHash: hash, expiresAt: plus(30 * 60_000), data: { a: 1 } });
      assert.equal(await repo.consumeToken(hash, 'verify_email', T0), null, 'wrong purpose');
      const t = await repo.consumeToken(hash, 'reset_password', T0);
      assert.deepEqual(t!.data, { a: 1 });
      assert.equal(await repo.consumeToken(hash, 'reset_password', T0), null, 'second use refused');
      const exp = h();
      await repo.createToken({ userId: u.id, purpose: 'verify_email', tokenHash: exp, expiresAt: plus(1000), data: {} });
      assert.equal(await repo.consumeToken(exp, 'verify_email', plus(1000)), null, 'expired');
      const ch = h();
      await repo.createToken({ userId: u.id, purpose: 'mfa_challenge', tokenHash: ch, expiresAt: plus(300_000), data: {} });
      assert.equal(await repo.addTokenAttempt(ch), 1);
      assert.equal(await repo.addTokenAttempt(ch), 2);
      assert.ok(await repo.peekToken(ch, 'mfa_challenge', T0));
      await repo.voidTokens(u.id, 'mfa_challenge', T0);
      assert.equal(await repo.peekToken(ch, 'mfa_challenge', T0), null);
      assert.equal(await repo.addTokenAttempt(ch), null);
    });

    test('concurrent consumes: exactly one wins', async () => {
      const u = (await newUser(repo))!;
      const hash = h();
      await repo.createToken({ userId: u.id, purpose: 'reset_password', tokenHash: hash, expiresAt: plus(60_000), data: {} });
      const results = await Promise.all(Array.from({ length: 8 }, () => repo.consumeToken(hash, 'reset_password', T0)));
      assert.equal(results.filter(Boolean).length, 1);
    });

    test('TOTP steps move forward only (replay guard)', async () => {
      const u = (await newUser(repo))!;
      await repo.upsertTotp(u.id, 'k1:a:b:c');
      await repo.enableTotp(u.id, T0, 100);
      assert.equal(await repo.useTotpStep(u.id, 100), false, 'enrolment step already used');
      assert.equal(await repo.useTotpStep(u.id, 101), true);
      assert.equal(await repo.useTotpStep(u.id, 101), false);
      assert.equal(await repo.useTotpStep(u.id, 99), false);
      assert.equal((await repo.getTotp(u.id))!.lastUsedStep, 101);
      await repo.deleteTotp(u.id);
      assert.equal(await repo.getTotp(u.id), null);
    });

    test('recovery codes are single use and replaced as a set', async () => {
      const u = (await newUser(repo))!;
      const codes = [h(), h(), h()];
      await repo.replaceRecoveryCodes(u.id, codes);
      assert.equal(await repo.countRecoveryCodes(u.id), 3);
      assert.equal(await repo.useRecoveryCode(u.id, codes[0]!, T0), true);
      assert.equal(await repo.useRecoveryCode(u.id, codes[0]!, T0), false);
      assert.equal(await repo.countRecoveryCodes(u.id), 2);
      await repo.replaceRecoveryCodes(u.id, [h()]);
      assert.equal(await repo.useRecoveryCode(u.id, codes[1]!, T0), false, 'old set gone');
      assert.equal(await repo.countRecoveryCodes(u.id), 1);
    });

    test('passkeys: unique credential, counter only moves forward', async () => {
      const u = (await newUser(repo))!;
      const credentialId = randomBytes(32).toString('base64url');
      const p = (await repo.addPasskey({ userId: u.id, credentialId, publicKey: Buffer.from([1, 2, 3, 250]), signCount: 5, name: 'Phone', backedUp: true }))!;
      assert.deepEqual(p.publicKey, Buffer.from([1, 2, 3, 250]));
      assert.equal(p.backedUp, true);
      assert.equal(await repo.addPasskey({ userId: u.id, credentialId, publicKey: Buffer.from([9]), signCount: 0, name: 'Dup', backedUp: false }), null);
      assert.equal(await repo.advancePasskeyCounter(p.id, 6, T0), true);
      assert.equal(await repo.advancePasskeyCounter(p.id, 6, T0), false);
      assert.equal(await repo.advancePasskeyCounter(p.id, 3, T0), false);
      assert.equal((await repo.findPasskey(credentialId))!.signCount, 6);
      assert.equal((await repo.listPasskeys(u.id)).length, 1);
      const other = (await newUser(repo))!;
      assert.equal(await repo.deletePasskey(other.id, p.id), false, 'cannot delete someone else\'s passkey');
      assert.equal(await repo.deletePasskey(u.id, 'not-a-uuid'), false);
      assert.equal(await repo.deletePasskey(u.id, p.id), true);
      assert.equal(await repo.findPasskey(credentialId), null);
    });

    test('devices, login events, outbox dedupe', async () => {
      const u = (await newUser(repo))!;
      const dh = h();
      assert.equal(await repo.isKnownDevice(u.id, dh), false);
      await repo.addKnownDevice(u.id, dh);
      await repo.addKnownDevice(u.id, dh);
      assert.equal(await repo.isKnownDevice(u.id, dh), true);
      await repo.logLoginEvent({ userId: u.id, emailHash: null, result: 'bad_password', ip: '198.51.100.1', userAgent: 'x', at: T0 });
      await repo.logLoginEvent({ userId: u.id, emailHash: null, result: 'success', ip: '198.51.100.1', userAgent: 'x', at: plus(1000) });
      const ev = await repo.listLoginEvents(u.id, 10);
      assert.deepEqual(ev.map((e) => e.result), ['success', 'bad_password']);
      assert.equal(await repo.enqueueEmail(`k-${u.id}`, { to: u.email }), true);
      assert.equal(await repo.enqueueEmail(`k-${u.id}`, { to: u.email }), false);
    });

    test('Google links: one per Google account, one per customer (also when racing), removable', async () => {
      const a = (await newUser(repo))!; const b = (await newUser(repo))!;
      const sub = `g${randomBytes(6).toString('hex')}`;
      const tries = await Promise.all([a, b, a].map((u) => repo.addExternalIdentity({ userId: u.id, provider: 'google', subject: sub, email: 'x@gmail.com' })));
      assert.equal(tries.filter(Boolean).length, 1, 'only one customer gets this Google account');
      const owner = (await repo.findExternalIdentity('google', sub))!;
      assert.equal(await repo.addExternalIdentity({ userId: owner.userId, provider: 'google', subject: `${sub}2`, email: 'y@gmail.com' }), null, 'one Google per customer');
      assert.equal((await repo.findExternalIdentityOfUser(owner.userId, 'google'))!.subject, sub);
      assert.equal(await repo.removeExternalIdentity(owner.userId, 'google'), true);
      assert.equal(await repo.removeExternalIdentity(owner.userId, 'google'), false);
      assert.equal(await repo.findExternalIdentity('google', sub), null);
    });

    test('staff store: counts only; status moves only from the state expected; 2-step goes in one step; one email per key', async () => {
      const u = (await newUser(repo))!;
      const other = (await newUser(repo))!;
      assert.equal(await store.signInState(randomUUID(), T0), null);
      assert.equal(await store.signInState(`x' OR '1'='1`, T0), null);
      assert.deepEqual(await store.signInState(u.id, T0), { status: 'active', authenticator: false, passkeys: 0, sessions: 0 });
      // Sign-in data: an authenticator app, recovery codes, two passkeys, an open 2-step challenge, three sessions
      // (one live, one expired, one signed out) and another customer's passkey and session.
      await repo.upsertTotp(u.id, 'k1:not-really-sealed');
      assert.equal((await store.signInState(u.id, T0))!.authenticator, false, 'an authenticator still being set up is not on');
      await repo.enableTotp(u.id, T0, 1);
      await repo.replaceRecoveryCodes(u.id, [h(), h()]);
      for (const who of [u, u, other]) {
        assert.ok(await repo.addPasskey({ userId: who.id, credentialId: randomBytes(32).toString('base64url'), publicKey: Buffer.from([1, 2]), signCount: 0, name: 'Key', backedUp: false }));
      }
      const challenge = h();
      await repo.createToken({ userId: u.id, purpose: 'mfa_challenge', tokenHash: challenge, expiresAt: plus(600_000), data: {} });
      const session = (who: string, ms: number) => repo.createSession({ userId: who, tokenHash: h(), level: 'full', idleExpiresAt: plus(ms), expiresAt: plus(ms), ip: null, userAgent: null, now: T0 });
      await session(u.id, 3_600_000); await session(u.id, 1_000);
      await repo.revokeSession((await session(u.id, 3_600_000)).id, T0);
      await session(other.id, 3_600_000);
      const at = plus(10_000);
      assert.deepEqual(await store.signInState(u.id, at), { status: 'active', authenticator: true, passkeys: 2, sessions: 1 });

      assert.equal(await store.setStatus(u.id, 'locked', 'active'), false, 'not locked: nothing to unlock');
      assert.equal(await store.setStatus(u.id, 'active', 'locked'), true);
      assert.equal(await store.setStatus(u.id, 'active', 'locked'), false, 'a second lock changes nothing');
      assert.equal((await repo.findUserById(u.id))!.status, 'locked');
      assert.equal(await store.setStatus('not-a-uuid', 'active', 'locked'), false);

      assert.deepEqual(await store.removeTwoStep(u.id, at), { authenticator: true, passkeys: 2 });
      assert.equal(await repo.getTotp(u.id), null);
      assert.equal(await repo.countRecoveryCodes(u.id), 0);
      assert.equal(await repo.peekToken(challenge, 'mfa_challenge', at), null, 'the open 2-step challenge is void');
      assert.equal((await repo.listPasskeys(other.id)).length, 1, 'another customer keeps theirs');
      assert.deepEqual(await store.removeTwoStep(u.id, at), { authenticator: false, passkeys: 0 }, 'a repeat removes nothing more');

      assert.equal(await store.revokeAllSessions(u.id, at), 2, 'the live one and the expired one');
      assert.equal(await store.revokeAllSessions(u.id, at), 0);
      assert.equal((await repo.listActiveSessions(other.id, at)).length, 1, "another customer's session stays");
      assert.deepEqual(await store.signInState(u.id, at), { status: 'locked', authenticator: false, passkeys: 0, sessions: 0 });

      await store.markSecurityChanged(u.id, at);
      assert.equal((await repo.findUserById(u.id))!.securityChangedAt.getTime(), at.getTime());
      await repo.setAntiPhishingCode(u.id, 'BLUE-FOX');
      const key = `security_change:${u.id}:staff:1`;
      assert.equal(await store.queueSecurityEmail(u.id, key, 'Two-step sign-in was turned off'), true);
      assert.equal(await store.queueSecurityEmail(u.id, key, 'Two-step sign-in was turned off'), false, 'once per key');
      assert.deepEqual(await peekEmail(key), { to: u.email, template: 'security_change', locale: 'en', antiPhishingCode: 'BLUE-FOX', vars: { what: 'Two-step sign-in was turned off' } });
      assert.equal(await store.queueSecurityEmail(randomUUID(), `${key}:x`, 'x'), false, 'no customer, no email');
    });

    test('hostile strings are stored as data, never run as SQL', async () => {
      const evil = `x'); DROP TABLE users; --@example.com`;
      const u = await newUser(repo, evil.toLowerCase());
      assert.ok(u);
      assert.equal((await repo.findUserByEmail(evil.toLowerCase()))!.id, u!.id);
      assert.ok(await repo.findUserById(u!.id), 'users table still exists');
    });
  });
}
