/**
 * Checks a profile photo from its bytes only (the browser's name and type are ignored) and removes camera data.
 * The browser sends a JPEG it drew itself (square, at most 512 px); anything else is refused. APP1-APP15 and comment
 * segments (EXIF location, device, XMP, text) are dropped before saving; the picture data is kept as it is.
 */
import { inspectFile } from '@helogen/kyc';

export const AVATAR = { maxBytes: 200 * 1024, minSide: 64, maxSide: 512 } as const;
export type AvatarProblem = 'empty' | 'too_big' | 'type' | 'size';
export type AvatarCheck = { ok: true; data: Buffer; width: number; height: number } | { ok: false; problem: AvatarProblem };

const SOF = (m: number) => (m >= 0xc0 && m <= 0xc3) || (m >= 0xc5 && m <= 0xc7) || (m >= 0xc9 && m <= 0xcb) || (m >= 0xcd && m <= 0xcf);

export function checkAvatar(bytes: Buffer): AvatarCheck {
  if (!bytes.length) return { ok: false, problem: 'empty' };
  if (bytes.length > AVATAR.maxBytes) return { ok: false, problem: 'too_big' };
  const kind = inspectFile(bytes);
  if (!kind.ok || kind.mime !== 'image/jpeg') return { ok: false, problem: 'type' };
  const keep: Buffer[] = [bytes.subarray(0, 2)];
  let i = 2, w = 0, h = 0;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) return { ok: false, problem: 'type' };
    const m = bytes[i + 1]!;
    if (m === 0xff) { i += 1; continue; } // fill byte
    const len = bytes.readUInt16BE(i + 2);
    if (len < 2 || i + 2 + len > bytes.length) return { ok: false, problem: 'type' };
    if (m === 0xda) { keep.push(bytes.subarray(i)); break; } // start of scan: the rest is picture data
    if (SOF(m)) { if (len < 7) return { ok: false, problem: 'type' }; h = bytes.readUInt16BE(i + 5); w = bytes.readUInt16BE(i + 7); }
    const drop = (m >= 0xe1 && m <= 0xef) || m === 0xfe;
    if (!drop) keep.push(bytes.subarray(i, i + 2 + len));
    i += 2 + len;
  }
  if (!w || !h) return { ok: false, problem: 'type' };
  if (w < AVATAR.minSide || h < AVATAR.minSide || w > AVATAR.maxSide || h > AVATAR.maxSide) return { ok: false, problem: 'size' };
  return { ok: true, data: Buffer.concat(keep), width: w, height: h };
}
