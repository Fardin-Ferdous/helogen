/**
 * Customer and staff messages, the support PIN and partner applications: small pure checks.
 *
 * Messages are shown only as React text (never as HTML), so characters like < and & are kept as typed:
 * a customer may well write "balance < 100". What is removed: control characters (except new lines),
 * invisible and right-to-left override characters (they can disguise text), and runs of blank lines.
 */
import { CONTROL, INVISIBLE } from '@helogen/insight';

export const MESSAGE_MAX = 4_000;
export const SUBJECT_MAX = 120;

/** Multi-line plain text of at most `max` characters, or null when nothing is left. */
export function cleanMessage(v: unknown, max = MESSAGE_MAX): string | null {
  if (typeof v !== 'string' || v.length > max * 4) return null;
  let s = v.normalize('NFC').replace(/\r\n?/g, '\n').replace(/\t/g, ' ');
  s = s.replace(CONTROL, '').replace(INVISIBLE, '');
  s = s.split('\n').map((line) => line.replace(/ {2,}/g, ' ').trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!s || [...s].length > max) return null;
  return s;
}

/** One line (subjects, website names). */
export function cleanLine(v: unknown, min: number, max: number): string | null {
  const s = cleanMessage(v, max * 2);
  if (!s) return null;
  const line = s.replace(/\s+/g, ' ').trim();
  const n = [...line].length;
  return n >= min && n <= max ? line : null;
}

/** A partner's website: an https address with a normal host name (shown as text, never as a link). */
export function cleanWebsite(v: unknown): string | null {
  const s = cleanLine(v, 4, 200);
  if (!s) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    if (u.protocol !== 'https:' || u.username || u.password || u.port || !/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(u.hostname)) return null;
    return `${u.hostname}${u.pathname === '/' ? '' : u.pathname}`.slice(0, 200);
  } catch { return null; }
}

/* ---------------- support PIN ---------------- */
const COMMON_PINS = new Set(['123456', '654321', '123123', '112233', '121212', '111222', '000000', '696969', '159753', '147258', '258369', '123321', '102030', '101010', '202020']);

/**
 * A support PIN is 6 digits and not guessable: not one digit repeated, not a straight run up or down,
 * not a repeated pair or triple, not a well-known PIN.
 */
export function checkPin(v: unknown): 'ok' | 'format' | 'weak' {
  if (typeof v !== 'string' || !/^\d{6}$/.test(v)) return 'format';
  const d = [...v].map(Number);
  const step = d[1]! - d[0]!;
  if (Math.abs(step) <= 1 && d.every((x, i) => i === 0 || x - d[i - 1]! === step)) return 'weak';
  if (v === v.slice(0, 2).repeat(3) || v === v.slice(0, 3).repeat(2)) return 'weak';
  if (COMMON_PINS.has(v)) return 'weak';
  return 'ok';
}

/* ---------------- invite codes ---------------- */
// No 0/O, 1/I/L, so a code read aloud or copied by hand cannot be mistaken.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function newInviteCode(random: (n: number) => Buffer): string {
  const bytes = random(16);
  let out = '';
  for (let i = 0; out.length < 8 && i < bytes.length; i++) {
    const b = bytes[i]!;
    if (b < 248) out += CODE_ALPHABET[b % CODE_ALPHABET.length]; // 248 = 8 × 31: no bias
  }
  return out.length === 8 ? out : newInviteCode(random);
}
