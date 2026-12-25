/**
 * Keccak-256 (the Ethereum hash) and EIP-55 address checksums. Pure TypeScript with no imports, so the browser wallet
 * page and the server (Production readiness check of the company wallet) use the same code.
 */
const HEX_ADDR = /^0x[0-9a-fA-F]{40}$/;
// Small and slow on purpose: a few calls a page.
const M64 = (1n << 64n) - 1n;
const RC = [0x1n, 0x8082n, 0x800000000000808an, 0x8000000080008000n, 0x808bn, 0x80000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x8an, 0x88n, 0x80008009n, 0x8000000an, 0x8000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x800an, 0x800000008000000an, 0x8000000080008081n, 0x8000000000008080n, 0x80000001n, 0x8000000080008008n];
const ROT = [0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14];
const rotl = (v: bigint, n: number) => (n === 0 ? v : ((v << BigInt(n)) | (v >> BigInt(64 - n))) & M64);
function keccakF(a: bigint[]) {
  const c = new Array<bigint>(5);
  const b = new Array<bigint>(25);
  for (let round = 0; round < 24; round++) {
    for (let x = 0; x < 5; x++) c[x] = a[x]! ^ a[x + 5]! ^ a[x + 10]! ^ a[x + 15]! ^ a[x + 20]!;
    for (let x = 0; x < 5; x++) {
      const d = c[(x + 4) % 5]! ^ rotl(c[(x + 1) % 5]!, 1);
      for (let y = 0; y < 25; y += 5) a[x + y] = a[x + y]! ^ d;
    }
    for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) b[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(a[x + 5 * y]!, ROT[x + 5 * y]!);
    for (let y = 0; y < 25; y += 5) for (let x = 0; x < 5; x++) a[x + y] = b[x + y]! ^ ((M64 ^ b[((x + 1) % 5) + y]!) & b[((x + 2) % 5) + y]!);
    a[0] = a[0]! ^ RC[round]!;
  }
}
export function keccak256Hex(bytes: Uint8Array): string {
  const rate = 136;
  const msg = new Uint8Array(bytes.length + (rate - (bytes.length % rate)));
  msg.set(bytes);
  msg[bytes.length] = msg[bytes.length]! ^ 0x01;
  msg[msg.length - 1] = msg[msg.length - 1]! ^ 0x80;
  const a = new Array<bigint>(25).fill(0n);
  for (let off = 0; off < msg.length; off += rate) {
    for (let i = 0; i < rate / 8; i++) {
      let lane = 0n;
      for (let k = 7; k >= 0; k--) lane = (lane << 8n) | BigInt(msg[off + i * 8 + k]!);
      a[i] = a[i]! ^ lane;
    }
    keccakF(a);
  }
  let out = '';
  for (let i = 0; i < 4; i++) for (let k = 0; k < 8; k++) out += Number((a[i]! >> BigInt(8 * k)) & 0xffn).toString(16).padStart(2, '0');
  return out;
}
/** The EIP-55 mixed-case form of an address. */
export function checksumAddress(addr: string): string {
  const lower = addr.slice(2).toLowerCase();
  const h = keccak256Hex(new TextEncoder().encode(lower));
  let out = '0x';
  for (let i = 0; i < 40; i++) out += parseInt(h[i]!, 16) >= 8 ? lower[i]!.toUpperCase() : lower[i]!;
  return out;
}
/**
 * A usable address: 0x and 40 hex characters, not the zero address, and when it has mixed case the EIP-55
 * checksum must match (catches most typing and copy mistakes). All-lowercase or all-uppercase has no checksum.
 */
export function isAddress(s: unknown): s is string {
  if (typeof s !== 'string' || !HEX_ADDR.test(s) || /^0x0{40}$/i.test(s)) return false;
  const body = s.slice(2);
  if (body === body.toLowerCase() || body === body.toUpperCase()) return true;
  return checksumAddress(s) === s;
}

