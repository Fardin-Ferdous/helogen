/**
 * Authenticator-app codes (RFC 6238 TOTP, SHA-1, 6 digits, 30 s) and recovery codes.
 * Replay guard: a code's time step can be used once; the caller stores the last used step.
 */
import { createHmac, randomBytes, randomInt } from 'node:crypto';
import { safeEqual, sha256 } from './crypto.ts';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx < 0) throw new Error('Invalid base32');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function newTotpSecret(): string {
  return base32Encode(randomBytes(20)); // 160 bits, as RFC 4226 recommends
}

export function hotp(secret: Buffer, counter: number): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac('sha1', secret).update(msg).digest();
  const off = h[h.length - 1]! & 0x0f;
  const bin = ((h[off]! & 0x7f) << 24) | (h[off + 1]! << 16) | (h[off + 2]! << 8) | h[off + 3]!;
  return String(bin % 1_000_000).padStart(6, '0');
}

export const STEP_SECONDS = 30;
export const stepAt = (nowMs: number) => Math.floor(nowMs / 1000 / STEP_SECONDS);

export function totp(secretB32: string, nowMs = Date.now()): string {
  return hotp(base32Decode(secretB32), stepAt(nowMs));
}

/**
 * Checks a code against the current step and one step either side (clock drift).
 * Returns the matched step, or null. Rejects any step <= lastUsedStep (replay).
 */
export function verifyTotp(secretB32: string, code: string, opts: { nowMs?: number; lastUsedStep?: number | null } = {}): number | null {
  const { nowMs = Date.now(), lastUsedStep = null } = opts;
  const digits = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(digits)) return null;
  const secret = base32Decode(secretB32);
  const now = stepAt(nowMs);
  let matched: number | null = null;
  // Check all three steps every time (no early exit) to keep timing flat.
  for (const s of [now - 1, now, now + 1]) {
    if (safeEqual(hotp(secret, s), digits) && (lastUsedStep === null || s > lastUsedStep)) matched = s;
  }
  return matched;
}

export function otpauthUri(secretB32: string, account: string, issuer = 'Helogen'): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secretB32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

/* ------------------------------------------------------------------ */
/* Recovery codes: 10 single-use codes, shown once, stored hashed       */
/* ------------------------------------------------------------------ */
const RC_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O/1/I/L confusion

export function newRecoveryCodes(count = 10): { codes: string[]; hashes: string[] } {
  const codes = Array.from({ length: count }, () => {
    const pick = () => Array.from({ length: 5 }, () => RC_ALPHABET[randomInt(RC_ALPHABET.length)]).join('');
    return `${pick()}-${pick()}`;
  });
  return { codes, hashes: codes.map(hashRecoveryCode) };
}

export function hashRecoveryCode(code: string): string {
  return sha256(`rc:${code.toUpperCase().replace(/[^A-Z0-9]/g, '')}`);
}
