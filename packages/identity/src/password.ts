/**
 * Passwords (NIST SP 800-63B-4 + OWASP):
 * - Length 8–64, any characters, spaces allowed, no composition rules (NIST says not to force them).
 * - Blocked if common, breached, or built from the user's email.
 * - Hashed with scrypt (memory-hard; OWASP-accepted). Argon2id is preferred and needs a package;
 *   the versioned format lets us move to it later and rehash on next login.
 */
import { scrypt as scryptCb, randomBytes, timingSafeEqual, createHash } from 'node:crypto';

export interface ScryptParams { N: number; r: number; p: number; keyLen: number }
/** OWASP minimum is N=2^17, r=8, p=1. */
export const DEFAULT_SCRYPT: ScryptParams = { N: 2 ** 17, r: 8, p: 1, keyLen: 32 };

function scrypt(password: string, salt: Buffer, p: ScryptParams): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scryptCb(password.normalize('NFKC'), salt, p.keyLen, { N: p.N, r: p.r, p: p.p, maxmem: 256 * p.N * p.r + 1024 * 1024 }, (e, k) =>
      e ? reject(e) : resolve(k),
    ),
  );
}

/** Format: scrypt$1$N$r$p$salt$hash (base64url). */
export async function hashPassword(password: string, params: ScryptParams = DEFAULT_SCRYPT): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, params);
  return ['scrypt', '1', params.N, params.r, params.p, salt.toString('base64url'), key.toString('base64url')].join('$');
}

export async function verifyPassword(
  password: string,
  stored: string,
  current: ScryptParams = DEFAULT_SCRYPT,
): Promise<{ ok: boolean; needsRehash: boolean }> {
  const parts = stored.split('$');
  if (parts.length !== 7 || parts[0] !== 'scrypt' || parts[1] !== '1') return { ok: false, needsRehash: false };
  const [, , n, r, p, saltB64, keyB64] = parts as string[];
  const params = { N: Number(n), r: Number(r), p: Number(p), keyLen: Buffer.from(keyB64!, 'base64url').length };
  if (![params.N, params.r, params.p].every(Number.isSafeInteger) || params.N > 2 ** 20) return { ok: false, needsRehash: false };
  const key = await scrypt(password, Buffer.from(saltB64!, 'base64url'), params);
  const expected = Buffer.from(keyB64!, 'base64url');
  const ok = key.length === expected.length && timingSafeEqual(key, expected);
  const needsRehash = ok && (params.N < current.N || params.r !== current.r || params.p !== current.p || params.keyLen !== current.keyLen);
  return { ok, needsRehash };
}

/* ------------------------------------------------------------------ */
/* Password policy                                                      */
/* ------------------------------------------------------------------ */

// Short offline list of the most common passwords. The breach checker adds the full HIBP list online.
const COMMON = new Set(
  `password 12345678 123456789 1234567890 qwerty123 password1 11111111 iloveyou princess sunshine qwertyuiop
   1q2w3e4r 1qaz2wsx 00000000 abc12345 password123 admin123 welcome1 letmein1 football baseball dragon123
   monkey123 trustno1 passw0rd superman 987654321 qwerty12 zaq12wsx asdfghjkl 123123123 88888888 bangladesh
   dhaka1234 forex123 trading1 trader123 exness123 metatrader helogen1 helogen123 changeme`.split(/\s+/).filter(Boolean),
);

export type PasswordProblem = 'too-short' | 'too-long' | 'common' | 'contains-email' | 'breached' | 'repetitive';

export interface BreachChecker {
  /** Returns how many times the password appears in known breaches (0 = not found). Must not throw. */
  count(password: string): Promise<number>;
}

/** Offline checker: always 0. Used when the online check is disabled or unreachable. */
export const noBreachCheck: BreachChecker = { count: async () => 0 };

/**
 * Have I Been Pwned "range" API (k-anonymity: only the first 5 hex chars of the SHA-1 leave the server).
 * Fails open (returns 0) on network error so an outage never blocks sign-up; the offline list still applies.
 */
export function hibpChecker(fetchImpl: typeof fetch = fetch, timeoutMs = 2500): BreachChecker {
  return {
    async count(password) {
      const sha1 = createHash('sha1').update(password).digest('hex').toUpperCase();
      const prefix = sha1.slice(0, 5);
      const suffix = sha1.slice(5);
      try {
        const res = await fetchImpl(`https://api.pwnedpasswords.com/range/${prefix}`, {
          headers: { 'Add-Padding': 'true', 'User-Agent': 'helogen-identity' },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) return 0;
        for (const line of (await res.text()).split('\n')) {
          const [s, c] = line.trim().split(':');
          if (s === suffix) return Number(c) || 0;
        }
        return 0;
      } catch {
        return 0;
      }
    },
  };
}

export async function checkPassword(
  password: string,
  opts: { email?: string; breach?: BreachChecker } = {},
): Promise<PasswordProblem[]> {
  const problems: PasswordProblem[] = [];
  const len = [...password.normalize('NFKC')].length;
  if (len < 8) problems.push('too-short');
  if (len > 64) problems.push('too-long');
  const lower = password.toLowerCase();
  if (COMMON.has(lower)) problems.push('common');
  if (/^(.)\1+$/.test(password) || /^(?:0123456789|1234567890|abcdefghij)/i.test(password)) problems.push('repetitive');
  if (opts.email) {
    const local = opts.email.toLowerCase().split('@')[0] ?? '';
    if (local.length >= 4 && lower.includes(local)) problems.push('contains-email');
  }
  if (problems.length === 0 && opts.breach && (await opts.breach.count(password)) > 0) problems.push('breached');
  return problems;
}

/** Plain-language messages for each problem (Words guide). */
export const PASSWORD_MESSAGES: Record<PasswordProblem, string> = {
  'too-short': 'Use at least 8 characters.',
  'too-long': 'Use 64 characters or fewer.',
  common: 'This password is too common. Pick another.',
  'contains-email': 'Do not use your email in your password.',
  breached: 'This password appeared in a data leak. Pick another.',
  repetitive: 'Avoid repeated or simple sequences.',
};
