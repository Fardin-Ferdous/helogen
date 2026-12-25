/**
 * Checks a shared chart picture from its bytes only (the browser's name and type are ignored). The browser sends a
 * PNG it drew from the chart; anything else is refused. Every chunk's length and CRC must be right, the picture must
 * be 100 to 4096 pixels a side, and only picture chunks are kept: text, time, EXIF and any unknown chunk is dropped.
 */
import { crc32 } from 'node:zlib';

export const SNAPSHOT = { maxBytes: 3 * 1024 * 1024, minSide: 100, maxSide: 4096 } as const;
export type SnapshotProblem = 'empty' | 'too_big' | 'type' | 'size';
export type SnapshotCheck = { ok: true; data: Buffer; width: number; height: number } | { ok: false; problem: SnapshotProblem };

const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Chunks a plain canvas PNG may hold; everything else is left out of the saved copy. */
const KEEP = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND', 'sRGB', 'gAMA', 'cHRM', 'pHYs']);
const CHUNKS_MAX = 20_000;

export function checkSnapshot(bytes: Buffer): SnapshotCheck {
  if (!bytes.length) return { ok: false, problem: 'empty' };
  if (bytes.length > SNAPSHOT.maxBytes) return { ok: false, problem: 'too_big' };
  if (bytes.length < SIG.length + 12 * 3 || !bytes.subarray(0, 8).equals(SIG)) return { ok: false, problem: 'type' };
  const keep: Buffer[] = [SIG];
  let i = 8, w = 0, h = 0, n = 0, end = false, idat = false;
  while (i < bytes.length) {
    if (++n > CHUNKS_MAX || i + 12 > bytes.length) return { ok: false, problem: 'type' };
    const len = bytes.readUInt32BE(i);
    const type = bytes.toString('latin1', i + 4, i + 8);
    if (!/^[A-Za-z]{4}$/.test(type) || len > bytes.length - i - 12) return { ok: false, problem: 'type' };
    const chunk = bytes.subarray(i, i + 12 + len);
    if (crc32(chunk.subarray(4, 8 + len)) !== chunk.readUInt32BE(8 + len)) return { ok: false, problem: 'type' };
    if (n === 1) {
      if (type !== 'IHDR' || len !== 13) return { ok: false, problem: 'type' };
      w = chunk.readUInt32BE(8); h = chunk.readUInt32BE(12);
    } else if (type === 'IHDR') return { ok: false, problem: 'type' };
    if (type === 'IDAT') idat = true;
    if (KEEP.has(type)) keep.push(chunk);
    i += 12 + len;
    if (type === 'IEND') { end = true; break; }
  }
  if (!end || !idat || i !== bytes.length) return { ok: false, problem: 'type' };
  if (w < SNAPSHOT.minSide || h < SNAPSHOT.minSide || w > SNAPSHOT.maxSide || h > SNAPSHOT.maxSide) return { ok: false, problem: 'size' };
  return { ok: true, data: Buffer.concat(keep), width: w, height: h };
}

/** A snapshot id: 22 characters of URL-safe base64 (128 random bits). */
export const isSnapshotId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{22}$/.test(v);
