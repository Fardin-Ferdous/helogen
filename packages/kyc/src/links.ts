/**
 * Signed, short-lived links to view a document: "<docId>.<userId>.<expiresUnix>.<hmac>".
 * The HMAC key is derived from the app secret for this purpose only. A link only works for the
 * signed-in owner (checked again by the route), and only until it expires (5 minutes).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { UPLOAD } from './config.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class LinkSigner {
  private readonly key: Buffer;
  constructor(secret: string) {
    if (secret.length < 32) throw new Error('Link secret must be at least 32 characters');
    this.key = createHmac('sha256', secret).update('helogen/kyc-file-link/v1').digest();
  }
  private mac(body: string) { return createHmac('sha256', this.key).update(body).digest('base64url'); }

  sign(docId: string, userId: string, now = Date.now()): string {
    const body = `${docId}.${userId}.${Math.floor(now / 1000) + UPLOAD.linkSeconds}`;
    return `${body}.${this.mac(body)}`;
  }

  verify(token: string, now = Date.now()): { docId: string; userId: string } | null {
    if (typeof token !== 'string' || token.length > 200) return null;
    const parts = token.split('.');
    if (parts.length !== 4) return null;
    const [docId, userId, exp, mac] = parts as [string, string, string, string];
    if (!UUID.test(docId) || !UUID.test(userId) || !/^\d{1,12}$/.test(exp)) return null;
    const want = Buffer.from(this.mac(`${docId}.${userId}.${exp}`));
    const got = Buffer.from(mac);
    if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
    if (Number(exp) * 1000 < now) return null;
    if (Number(exp) * 1000 > now + UPLOAD.linkSeconds * 1000 + 5_000) return null; // never longer than 5 minutes
    return { docId, userId };
  }
}
