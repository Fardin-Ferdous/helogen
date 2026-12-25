/** TEST-ONLY: builds small real JPEG / PNG / PDF files and hostile variants of them. */
import { deflateSync, crc32 } from 'node:zlib';
import { randomBytes } from 'node:crypto';

export function jpeg(opts: { w?: number; h?: number; comment?: string; body?: number } = {}): Buffer {
  const w = opts.w ?? 640, h = opts.h ?? 480;
  const seg = (marker: number, payload: Buffer) => { const b = Buffer.alloc(4); b[0] = 0xff; b[1] = marker; b.writeUInt16BE(payload.length + 2, 2); return Buffer.concat([b, payload]); };
  const app0 = seg(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1'));
  const sof = Buffer.alloc(15); sof[0] = 8; sof.writeUInt16BE(h, 1); sof.writeUInt16BE(w, 3); sof[5] = 3;
  const parts = [Buffer.from([0xff, 0xd8]), app0];
  if (opts.comment) parts.push(seg(0xfe, Buffer.from(opts.comment, 'latin1')));
  parts.push(seg(0xc0, sof), seg(0xda, Buffer.from([1, 1, 0, 0, 0x3f, 0])));
  // Image data: random bytes with every 0xFF stuffed (0xFF 0x00), like a real encoder.
  const data = [...randomBytes(opts.body ?? 2048)].flatMap((x) => (x === 0xff ? [0xff, 0] : [x]));
  parts.push(Buffer.from(data), Buffer.from([0xff, 0xd9]));
  return Buffer.concat(parts);
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
export function png(opts: { w?: number; h?: number; text?: string } = {}): Buffer {
  const w = opts.w ?? 32, h = opts.h ?? 32;
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = Buffer.alloc(Math.min(h, 64) * (1 + Math.min(w, 64) * 3), 0x80);
  const parts = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr)];
  if (opts.text) parts.push(chunk('tEXt', Buffer.from(`Comment\0${opts.text}`, 'latin1')));
  parts.push(chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}

export function pdf(extra = '', streams: string[] = []): Buffer {
  const objs = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R ' + extra + ' >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >> endobj',
  ];
  const head = Buffer.from(`%PDF-1.7\n${objs.join('\n')}\n`, 'latin1');
  const bodies = streams.map((s, i) => {
    const z = deflateSync(Buffer.from(s, 'latin1'));
    return Buffer.concat([Buffer.from(`${10 + i} 0 obj << /Type /ObjStm /Filter /FlateDecode /Length ${z.length} >>\nstream\n`, 'latin1'), z, Buffer.from('\nendstream\nendobj\n', 'latin1')]);
  });
  return Buffer.concat([head, ...bodies, Buffer.from('trailer << /Root 1 0 R >>\n%%EOF\n', 'latin1')]);
}

/** A stream that inflates to far more than the 64 MB budget. */
export function pdfBomb(): Buffer {
  const z = deflateSync(Buffer.alloc(80 * 1024 * 1024, 0x41), { level: 9 });
  return Buffer.concat([Buffer.from('%PDF-1.7\n1 0 obj << /Length 1 /Filter /FlateDecode >>\nstream\n', 'latin1'), z, Buffer.from('\nendstream\nendobj\ntrailer << >>\n%%EOF\n', 'latin1')]);
}

export const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';
