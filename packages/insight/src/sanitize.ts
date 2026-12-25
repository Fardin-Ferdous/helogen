/**
 * Everything from a news/calendar/analysis provider is treated as hostile text.
 *
 *  - Text: tags removed (and the whole content of script/style/iframe…), entities decoded, then tags removed
 *    again, control characters, zero-width and right-to-left override characters removed, whitespace
 *    folded to one line, length capped. The result is shown only as React text (never as HTML).
 *  - Links: https only, no user:password, no odd port, host must be on the allow-list. Anything else → no link.
 *  - Figures and price levels: short fixed patterns only ("3.2%", "-0.4", "256K", "1.08450").
 *  - Times: real ISO dates inside a window around now.
 */

const DANGEROUS_BLOCKS = /<(script|style|iframe|object|embed|svg|math|template|noscript|textarea|title|xmp)\b[\s\S]*?<\/\1\s*>/gi;
const TAG = /<\/?[a-z!?][^>]*>/gi;
// C0/C1 control characters (tab and newline are folded into spaces below).
export const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
// Zero-width, bidirectional overrides/isolates, word joiner, BOM, soft hyphen, line/paragraph separators.
export const INVISIBLE = /[\u00AD\u061C\u180E\u200B-\u200F\u2028-\u202E\u2060-\u2069\uFEFF]/g;

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', euro: '€', pound: '£', yen: '¥' };

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,8}|#\d{1,10}|[a-z]{2,8});/gi, (m, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isInteger(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return ' ';
      return String.fromCodePoint(code);
    }
    return NAMED[body.toLowerCase()] ?? m;
  });
}

/** Plain one-line text of at most `max` characters, or null when nothing usable is left. */
export function cleanText(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  // Cut absurd inputs before doing regex work on them (a provider sending megabytes is broken or hostile).
  let s = (v.length > max * 20 + 2_000 ? v.slice(0, max * 20 + 2_000) : v).normalize('NFC');
  s = s.replace(DANGEROUS_BLOCKS, ' ').replace(TAG, ' ');
  s = decodeEntities(s);
  s = s.replace(DANGEROUS_BLOCKS, ' ').replace(TAG, ' ');
  s = s.replace(CONTROL, ' ').replace(INVISIBLE, '');
  s = s.replace(/\s+/g, ' ').trim();
  if (!s) return null;
  const chars = [...s];
  if (chars.length > max) s = `${chars.slice(0, max - 1).join('').trimEnd()}…`;
  return s;
}

/** A safe https link on an allowed host, or null. `hosts` match exactly or as a parent domain. */
export function cleanUrl(v: unknown, hosts: readonly string[]): string | null {
  if (typeof v !== 'string' || v.length > 2_048 || !hosts.length) return null;
  const raw = v.trim();
  if (!/^https:\/\//i.test(raw) || /[\s\u0000-\u001F\\]/.test(raw)) return null;
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  const host = u.hostname.toLowerCase();
  const ok = hosts.some((h) => { const x = h.toLowerCase().replace(/^\.+/, ''); return x && (host === x || host.endsWith(`.${x}`)); });
  return ok ? u.href : null;
}

/** An economic figure as shown by providers: "3.2%", "-0.4", "256K", "1,250", "52.1". */
export function cleanFigure(v: unknown): string | null {
  if (typeof v === 'number') return Number.isFinite(v) && Math.abs(v) < 1e12 ? String(v) : null;
  if (typeof v !== 'string') return null;
  const s = v.trim().replace(/\u2212/g, '-');
  return /^[-+]?\d{1,9}(?:,\d{3})*(?:\.\d{1,6})?\s?(?:%|K|M|B|T|bp)?$/.test(s) && s.length <= 20 ? s : null;
}

/** A price level such as "1.08450" or "2650.40" (no sign, no exponent). */
export function cleanLevel(v: unknown): string | null {
  const s = typeof v === 'number' && Number.isFinite(v) && v > 0 ? String(v) : typeof v === 'string' ? v.trim() : '';
  return /^\d{1,9}(?:\.\d{1,8})?$/.test(s) && Number(s) > 0 ? s : null;
}

/** ISO time within ±windowDays of now, returned as a canonical ISO string. */
export function cleanTime(v: unknown, now: number, windowDays: number): string | null {
  if (typeof v !== 'string' || v.length > 40 || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/.test(v.trim())) return null;
  const t = Date.parse(v.trim());
  if (!Number.isFinite(t) || Math.abs(t - now) > windowDays * 86_400_000) return null;
  return new Date(t).toISOString();
}

/** Provider ids: short and plain; otherwise null (the caller derives one). */
export function cleanId(v: unknown): string | null {
  const s = typeof v === 'number' && Number.isSafeInteger(v) ? String(v) : v;
  return typeof s === 'string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(s) ? s : null;
}

export function oneOf<T extends string>(v: unknown, allowed: readonly T[]): T | null {
  return typeof v === 'string' && (allowed as readonly string[]).includes(v.trim().toLowerCase()) ? (v.trim().toLowerCase() as T) : null;
}

/** Reads the list out of a provider answer: either an array or { items: [...] }. Anything else → null. */
export function listOf(raw: unknown, max: number): unknown[] | null {
  const arr = Array.isArray(raw) ? raw : raw && typeof raw === 'object' && Array.isArray((raw as { items?: unknown }).items) ? (raw as { items: unknown[] }).items : null;
  return arr ? arr.slice(0, max) : null;
}

/** Own (not inherited) property; a provider's "__proto__" or "constructor" key never reaches anything. */
export function field(o: unknown, key: string): unknown {
  return o && typeof o === 'object' && !Array.isArray(o) && Object.hasOwn(o, key) ? (o as Record<string, unknown>)[key] : undefined;
}
