/**
 * Decides what an uploaded file really is, from its bytes only (the browser's name and type are ignored).
 * Accepts only well-formed JPEG, PNG and PDF; refuses anything that could run or hide something:
 * scripts inside images, data after the end of an image, PDFs with JavaScript/actions/attachments/forms,
 * encrypted PDFs (cannot be scanned), absurd image sizes.
 */
import { inflateSync } from 'node:zlib';
import { UPLOAD } from './config.ts';

export type FileKind = { mime: 'image/jpeg'; ext: 'jpg' } | { mime: 'image/png'; ext: 'png' } | { mime: 'application/pdf'; ext: 'pdf' };
export type FileProblem = 'empty' | 'too_big' | 'type' | 'broken' | 'active_content' | 'encrypted' | 'dimensions';
export type Inspection = ({ ok: true } & FileKind) | { ok: false; problem: FileProblem };

const no = (problem: FileProblem): Inspection => ({ ok: false, problem });

// Markers of web/script content that never belong in an ID photo (catch "image + HTML/PHP" polyglots).
// Every marker is 5+ characters, so random compressed image data practically never matches by accident.
const SCRIPT_MARKERS = [/<script/i, /<\?php/i, /<html/i, /<svg[\s>]/i, /<iframe/i, /javascript:/i];
// PDF names that can run code, start programs, carry files or forms. (Plain links and "open at page" are fine:
// real bank statements use them, and on their own they cannot run anything.)
const PDF_ACTIVE = ['/javascript', '/js', '/launch', '/embeddedfile', '/embeddedfiles', '/richmedia', '/xfa', '/acroform', '/submitform', '/importdata', '/gotor', '/gotoe'];

function hasScriptMarkers(b: Buffer): boolean {
  // latin1 keeps one character per byte, so binary data cannot hide a marker behind decoding.
  const s = b.toString('latin1');
  return SCRIPT_MARKERS.some((re) => re.test(s));
}

function inspectJpeg(b: Buffer): Inspection {
  if (b.length < 128 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) return no('broken');
  // End-of-image must be the last bytes (no hidden archive or page after the picture).
  if (b[b.length - 2] !== 0xff || b[b.length - 1] !== 0xd9) return no('broken');
  // Walk the segments up to the image data and read the size from the frame header.
  let i = 2;
  let w = 0, h = 0;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return no('broken');
    const marker = b[i + 1]!;
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { i += 2; continue; }
    const len = b.readUInt16BE(i + 2);
    if (len < 2 || i + 2 + len > b.length) return no('broken');
    if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) {
      if (len < 7) return no('broken');
      h = b.readUInt16BE(i + 5); w = b.readUInt16BE(i + 7);
    }
    if (marker === 0xda) break; // start of scan: image data follows
    i += 2 + len;
  }
  if (!w || !h) return no('broken');
  if (w > UPLOAD.maxImageSide || h > UPLOAD.maxImageSide) return no('dimensions');
  return { ok: true, mime: 'image/jpeg', ext: 'jpg' };
}

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function inspectPng(b: Buffer): Inspection {
  if (b.length < 57 || !b.subarray(0, 8).equals(PNG_SIG)) return no('broken');
  let i = 8;
  let first = true;
  let w = 0, h = 0;
  while (i + 12 <= b.length) {
    const len = b.readUInt32BE(i);
    const type = b.toString('latin1', i + 4, i + 8);
    if (!/^[A-Za-z]{4}$/.test(type) || len > b.length || i + 12 + len > b.length) return no('broken');
    if (first) {
      if (type !== 'IHDR' || len !== 13) return no('broken');
      w = b.readUInt32BE(i + 8); h = b.readUInt32BE(i + 12);
      first = false;
    }
    // Text chunks are where scripts hide in "valid" PNGs; ID photos never need them.
    if (/^(tEXt|zTXt|iTXt)$/.test(type) && hasScriptMarkers(b.subarray(i + 8, i + 8 + len))) return no('active_content');
    i += 12 + len;
    if (type === 'IEND') {
      if (i !== b.length) return no('broken'); // data after the end of the image
      if (!w || !h) return no('broken');
      if (w > UPLOAD.maxImageSide || h > UPLOAD.maxImageSide) return no('dimensions');
      return { ok: true, mime: 'image/png', ext: 'png' };
    }
  }
  return no('broken');
}

/** Turns PDF name escapes (/J#61vaScript) into plain text so they cannot dodge the check. */
function pdfNames(s: string): string {
  return s.replace(/#([0-9a-fA-F]{2})/g, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16))).toLowerCase();
}

function inspectPdf(b: Buffer): Inspection {
  if (!/^%PDF-(1\.[0-7]|2\.0)/.test(b.toString('latin1', 0, 8))) return no('broken');
  const tail = b.toString('latin1', Math.max(0, b.length - 1024));
  if (!/%%EOF\s*$/.test(tail)) return no('broken');
  // Objects can hide inside compressed streams (PDF 1.5+), so unpack every compressed stream and check it too.
  const parts = [b.toString('latin1')];
  let budget = 64 * 1024 * 1024; // never unpack more than 64 MB in total (zip-bomb guard)
  for (const m of b.toString('latin1').matchAll(/(?<!end)stream\r?\n/g)) {
    const start = m.index! + m[0].length;
    const end = b.indexOf('endstream', start, 'latin1');
    if (end < 0) return no('broken');
    if (budget <= 0) return no('broken');
    try {
      const out = inflateSync(b.subarray(start, end), { maxOutputLength: budget });
      budget -= out.length;
      parts.push(out.toString('latin1'));
    } catch (e) {
      if ((e as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') return no('broken');
      // Not compressed with deflate (images, plain streams): checked as raw bytes above.
    }
  }
  const text = pdfNames(parts.join('\n'));
  if (/\/encrypt\b/.test(text)) return no('encrypted');
  for (const name of PDF_ACTIVE) {
    // A name ends at whitespace or a delimiter, so "/js" does not match "/jsomething-else".
    if (new RegExp(`${name.replace('/', '\\/')}(?=[\\s/<>\\[\\]()%{}]|$)`).test(text)) return no('active_content');
  }
  if (SCRIPT_MARKERS.some((re) => re.test(text))) return no('active_content');
  return { ok: true, mime: 'application/pdf', ext: 'pdf' };
}

export function inspectFile(bytes: Buffer): Inspection {
  if (bytes.length === 0) return no('empty');
  if (bytes.length > UPLOAD.maxBytes) return no('too_big');
  let r: Inspection;
  if (bytes[0] === 0xff && bytes[1] === 0xd8) r = inspectJpeg(bytes);
  else if (bytes.subarray(0, 8).equals(PNG_SIG)) r = inspectPng(bytes);
  else if (bytes.toString('latin1', 0, 5) === '%PDF-') r = inspectPdf(bytes);
  else return no('type');
  if (r.ok && r.mime !== 'application/pdf' && hasScriptMarkers(bytes)) return no('active_content');
  return r;
}
