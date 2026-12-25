/** TEST-ONLY: a software passkey (P-256) that produces real WebAuthn messages. */
import { createHash, generateKeyPairSync, sign as cryptoSign, randomBytes } from 'node:crypto';
import type { RelyingParty } from '../src/webauthn.ts';

function cbor(v: unknown): Buffer {
  const head = (major: number, n: number) => {
    if (n < 24) return Buffer.from([(major << 5) | n]);
    if (n < 256) return Buffer.from([(major << 5) | 24, n]);
    const b = Buffer.alloc(3); b[0] = (major << 5) | 25; b.writeUInt16BE(n, 1); return b;
  };
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === 'string') { const s = Buffer.from(v); return Buffer.concat([head(3, s.length), s]); }
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (v instanceof Map) return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
  throw new Error('test encoder: unsupported');
}

export const RP: RelyingParty = { id: 'helogen.test', origin: 'https://helogen.test', name: 'Helogen' };

export function authenticator(rp: RelyingParty = RP) {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const cose = cbor(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x!, 'base64url')], [-3, Buffer.from(jwk.y!, 'base64url')]]));
  const credId = randomBytes(32);
  let counter = 0;
  const authData = (rpId: string, flags: number, withCred: boolean) => {
    const parts: Buffer[] = [createHash('sha256').update(rpId).digest(), Buffer.from([flags]), Buffer.alloc(4)];
    parts[2]!.writeUInt32BE(counter);
    if (withCred) {
      const len = Buffer.alloc(2); len.writeUInt16BE(credId.length);
      parts.push(Buffer.alloc(16), len, credId, cose);
    }
    return Buffer.concat(parts);
  };
  return {
    credId,
    create(challenge: string, o: { origin?: string; rpId?: string; flags?: number } = {}) {
      const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge, origin: o.origin ?? rp.origin }));
      const ad = authData(o.rpId ?? rp.id, o.flags ?? 0x45, true);
      return { clientDataJSON, attestationObject: cbor(new Map<string, unknown>([['fmt', 'none'], ['attStmt', new Map()], ['authData', ad]])) };
    },
    get(challenge: string, o: { origin?: string; flags?: number; counterStep?: number; type?: string } = {}) {
      counter += o.counterStep ?? 1;
      const clientDataJSON = Buffer.from(JSON.stringify({ type: o.type ?? 'webauthn.get', challenge, origin: o.origin ?? rp.origin }));
      const authenticatorData = authData(rp.id, o.flags ?? 0x05, false);
      const signature = cryptoSign('sha256', Buffer.concat([authenticatorData, createHash('sha256').update(clientDataJSON).digest()]), privateKey);
      return { clientDataJSON, authenticatorData, signature };
    },
  };
}

