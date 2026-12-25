// Test helper: read a zip written by xlsx.ts back into files, checking sizes and CRC-32 of every entry.
import { inflateRawSync } from 'node:zlib';
import { crc32 } from '../src/xlsx.ts';

export function unzip(b: Buffer): Map<string, string> {
  const end = b.length - 22;
  if (b.readUInt32LE(end) !== 0x06054b50) throw new Error('no end record');
  const count = b.readUInt16LE(end + 10), cdAt = b.readUInt32LE(end + 16);
  const out = new Map<string, string>();
  let p = cdAt;
  for (let i = 0; i < count; i++) {
    if (b.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central record');
    const crc = b.readUInt32LE(p + 16), packed = b.readUInt32LE(p + 20), size = b.readUInt32LE(p + 24), nl = b.readUInt16LE(p + 28), at = b.readUInt32LE(p + 42);
    const name = b.subarray(p + 46, p + 46 + nl).toString('utf8');
    if (b.readUInt32LE(at) !== 0x04034b50) throw new Error('bad local record');
    const ln = b.readUInt16LE(at + 26), lx = b.readUInt16LE(at + 28);
    const data = inflateRawSync(b.subarray(at + 30 + ln + lx, at + 30 + ln + lx + packed));
    if (data.length !== size || crc32(data) !== crc) throw new Error(`bad entry ${name}`);
    out.set(name, data.toString('utf8'));
    p += 46 + nl;
  }
  return out;
}
