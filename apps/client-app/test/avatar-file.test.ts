import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkAvatar, AVATAR } from '../lib/avatar-file.ts';

const seg = (marker: number, body: Buffer) => { const h = Buffer.alloc(4); h[0] = 0xff; h[1] = marker; h.writeUInt16BE(body.length + 2, 2); return Buffer.concat([h, body]); };
function jpeg({ w = 256, h = 256, exif = true, scan = 200 } = {}) {
  const sof = Buffer.alloc(15); sof[0] = 8; sof.writeUInt16BE(h, 1); sof.writeUInt16BE(w, 3); sof[5] = 3;
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    seg(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1')),
    ...(exif ? [seg(0xe1, Buffer.from('Exif\0\0GPS 23.8103N 90.4125E Pixel-9', 'latin1')), seg(0xfe, Buffer.from('made on my phone', 'latin1'))] : []),
    seg(0xc0, sof),
    seg(0xda, Buffer.from([1, 1, 0, 0, 63, 0])),
    Buffer.alloc(scan, 0x55),
    Buffer.from([0xff, 0xd9]),
  ]);
}

test('a real square JPEG is kept, without its camera data (location, device, comments)', () => {
  const r = checkAvatar(jpeg());
  assert.ok(r.ok);
  assert.equal(r.width, 256); assert.equal(r.height, 256);
  const s = r.data.toString('latin1');
  assert.ok(!s.includes('GPS') && !s.includes('Exif') && !s.includes('phone'));
  assert.ok(s.includes('JFIF'));
  assert.equal(r.data[r.data.length - 1], 0xd9);
});

test('abuse: not a JPEG, a picture with data after its end, too big, too small or too large a picture', () => {
  assert.deepEqual(checkAvatar(Buffer.alloc(0)), { ok: false, problem: 'empty' });
  assert.equal((checkAvatar(Buffer.from('<svg onload=alert(1)>'.padEnd(300, ' '))) as { problem: string }).problem, 'type');
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(300)]);
  assert.equal((checkAvatar(png) as { problem: string }).problem, 'type');
  assert.equal((checkAvatar(Buffer.concat([jpeg(), Buffer.from('<?php system($_GET[1]); ?>')])) as { problem: string }).problem, 'type');
  assert.equal((checkAvatar(jpeg({ scan: AVATAR.maxBytes })) as { problem: string }).problem, 'too_big');
  assert.equal((checkAvatar(jpeg({ w: 32, h: 32 })) as { problem: string }).problem, 'size');
  assert.equal((checkAvatar(jpeg({ w: 4000, h: 4000 })) as { problem: string }).problem, 'size');
  assert.ok(checkAvatar(jpeg({ exif: false })).ok);
});
