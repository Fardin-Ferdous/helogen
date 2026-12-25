import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32, deflateSync } from 'node:zlib';
import { checkSnapshot, isSnapshotId, SNAPSHOT } from '../lib/terminal/snapshot-file.ts';

function chunk(type: string, data: Buffer, badCrc = false): Buffer {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE((crc32(body) ^ (badCrc ? 1 : 0)) >>> 0);
  return Buffer.concat([len, body, crc]);
}
const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function png(w: number, h: number, extra: Buffer[] = []): Buffer {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  return Buffer.concat([SIG, chunk('IHDR', ihdr), ...extra, chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

test('snapshot: a plain canvas PNG passes and keeps its size', () => {
  const r = checkSnapshot(png(320, 200));
  assert.ok(r.ok);
  if (r.ok) { assert.equal(r.width, 320); assert.equal(r.height, 200); }
});

test('snapshot: text and unknown chunks are dropped from the saved copy', () => {
  const tagged = png(200, 200, [chunk('tEXt', Buffer.from('Author\0someone@example.com')), chunk('eXIf', Buffer.from('MM\0*')), chunk('pHYs', Buffer.alloc(9))]);
  const r = checkSnapshot(tagged);
  assert.ok(r.ok);
  if (r.ok) {
    assert.ok(!r.data.includes(Buffer.from('someone@example.com')));
    assert.ok(!r.data.includes(Buffer.from('eXIf')));
    assert.ok(r.data.includes(Buffer.from('pHYs')));
    assert.ok(checkSnapshot(r.data).ok); // the saved copy is itself a valid PNG
  }
});

test('snapshot: anything that is not a sound PNG is refused (abuse)', () => {
  assert.deepEqual(checkSnapshot(Buffer.alloc(0)), { ok: false, problem: 'empty' });
  assert.deepEqual(checkSnapshot(Buffer.alloc(SNAPSHOT.maxBytes + 1)), { ok: false, problem: 'too_big' });
  assert.equal((checkSnapshot(Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Buffer.alloc(200)])) as { problem: string }).problem, 'type'); // JPEG
  assert.equal((checkSnapshot(Buffer.from('<svg onload="alert(1)"></svg>'.padEnd(200))) as { problem: string }).problem, 'type');
  const good = png(200, 200);
  assert.equal((checkSnapshot(Buffer.concat([good, Buffer.from('<script>')])) as { problem: string }).problem, 'type'); // data after IEND
  assert.equal((checkSnapshot(good.subarray(0, good.length - 12)) as { problem: string }).problem, 'type'); // no IEND
  const badCrc = Buffer.concat([SIG, chunk('IHDR', good.subarray(16, 29), true), good.subarray(33)]);
  assert.equal((checkSnapshot(badCrc) as { problem: string }).problem, 'type');
  const lying = Buffer.from(good); lying.writeUInt32BE(0x7fffffff, 33); // IDAT says it is 2 GB long
  assert.equal((checkSnapshot(lying) as { problem: string }).problem, 'type');
  const twoHeaders = png(200, 200, [chunk('IHDR', good.subarray(16, 29))]);
  assert.equal((checkSnapshot(twoHeaders) as { problem: string }).problem, 'type');
  assert.deepEqual(checkSnapshot(png(50, 200)), { ok: false, problem: 'size' });
  assert.deepEqual(checkSnapshot(png(5000, 100)), { ok: false, problem: 'size' });
});

test('snapshot: link ids are 22 URL-safe characters only', () => {
  assert.ok(isSnapshotId('AbCdEfGhIjKlMnOpQrSt-_'));
  for (const bad of ['', 'short', 'AbCdEfGhIjKlMnOpQrSt-_x', '../../etc/passwd/aaaaaa', 'AbCdEfGhIjKlMnOpQrSt%2', "' OR 1=1 --aaaaaaaaaaa", 42, null]) assert.equal(isSnapshotId(bad), false, String(bad));
});
