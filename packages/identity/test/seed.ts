/**
 * Test-only: puts a customer's sign-in data in place through the identity repository, the only code that writes it.
 * Other packages' and apps' tests use this instead of naming the secret columns themselves (the staff app's code
 * and tests never do: packages/reports/test/staff-privacy.test.ts).
 */
import { randomBytes } from 'node:crypto';
import { PgRepo, type Query } from '../src/repo.ts';

const hex = () => randomBytes(32).toString('hex');

export async function seedSignIn(q: Query, userId: string, o: { sessions?: number; authenticator?: boolean; recoveryCodes?: number; passkeys?: number } = {}) {
  const repo = new PgRepo(q);
  const now = new Date();
  for (let i = 0; i < (o.sessions ?? 0); i++) {
    await repo.createSession({ userId, tokenHash: hex(), level: 'full', idleExpiresAt: new Date(now.getTime() + 3_600_000), expiresAt: new Date(now.getTime() + 7_200_000), ip: null, userAgent: null, now });
  }
  if (o.authenticator) { await repo.upsertTotp(userId, `k1:${hex()}`); await repo.enableTotp(userId, now, 1); }
  if (o.recoveryCodes) await repo.replaceRecoveryCodes(userId, Array.from({ length: o.recoveryCodes }, hex));
  for (let i = 0; i < (o.passkeys ?? 0); i++) {
    await repo.addPasskey({ userId, credentialId: randomBytes(32).toString('base64url'), publicKey: Buffer.from([1, 2, 3]), signCount: 0, name: `Key ${i + 1}`, backedUp: false });
  }
}

export const recoveryCodesLeft = (q: Query, userId: string) => new PgRepo(q).countRecoveryCodes(userId);
