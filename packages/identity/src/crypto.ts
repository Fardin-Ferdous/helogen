/**
 * Small, well-tested crypto helpers. Only Node's built-in crypto is used.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** URL-safe random token. 32 bytes = 256 bits. */
export function randomToken(bytes = 32): string {
  if (bytes < 16) throw new Error('Tokens need at least 128 bits');
  return randomBytes(bytes).toString('base64url');
}

/** SHA-256 hex. Tokens are stored only as this hash, so a database leak gives no usable tokens. */
export function sha256(input: string | Buffer): string {
  return createHash('sha256').update(input).digest('hex');
}

/** Constant-time string compare (equal-length check leaks only length). */
export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  if (x.length !== y.length) return false;
  return timingSafeEqual(x, y);
}

/**
 * Field encryption for secrets stored in the database (TOTP seeds, later ID numbers).
 * AES-256-GCM, random 96-bit IV, key id prefix for rotation: "k1:<iv>:<tag>:<ciphertext>".
 * The associated data binds a value to its row (e.g. the user id), so a ciphertext
 * copied to another user's row will not decrypt.
 */
export class FieldCipher {
  private readonly keys: Map<string, Buffer>;
  constructor(keys: Record<string, string>, private readonly currentKeyId: string) {
    this.keys = new Map();
    for (const [id, b64] of Object.entries(keys)) {
      if (!/^k\d+$/.test(id)) throw new Error('Key ids look like k1, k2…');
      const k = Buffer.from(b64, 'base64');
      if (k.length !== 32) throw new Error(`Key ${id} must be 32 bytes (base64)`);
      this.keys.set(id, k);
    }
    if (!this.keys.has(currentKeyId)) throw new Error('Current key id not found');
  }

  encrypt(plain: string, aad: string): string {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.keys.get(this.currentKeyId)!, iv);
    c.setAAD(Buffer.from(aad));
    const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return [this.currentKeyId, iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join(':');
  }

  decrypt(sealed: string, aad: string): string {
    const parts = sealed.split(':');
    if (parts.length !== 4) throw new Error('Bad ciphertext');
    const [id, iv, tag, ct] = parts as [string, string, string, string];
    const key = this.keys.get(id);
    if (!key) throw new Error('Unknown key id');
    const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'), { authTagLength: 16 });
    d.setAAD(Buffer.from(aad));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
  }

  /** True if the value was sealed with an older key and should be re-encrypted. */
  needsRotation(sealed: string): boolean {
    return !sealed.startsWith(`${this.currentKeyId}:`);
  }
}
