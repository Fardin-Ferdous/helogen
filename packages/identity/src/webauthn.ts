/**
 * Passkeys (WebAuthn Level 2/3), server side. ES256 (P-256) only — every major platform
 * authenticator supports it. Attestation is not required ("none"): we trust the passkey
 * to the account, not the device make.
 *
 * Checks done on every ceremony:
 *  - clientData.type, challenge (single use, issued by us), origin (exact match), not cross-origin
 *  - rpIdHash matches our RP ID
 *  - user present AND user verified flags (passkeys replace a password + second factor)
 *  - signature over authenticatorData || SHA-256(clientDataJSON)
 *  - signature counter never goes backwards (cloned-key signal) when the authenticator uses one
 */
import { createHash, createPublicKey, verify as cryptoVerify, type KeyObject } from 'node:crypto';
import { safeEqual } from './crypto.ts';

/* ---------------- Minimal CBOR decoder (RFC 8949), enough for WebAuthn ---------------- */
type CborValue = number | bigint | string | Buffer | boolean | null | undefined | CborValue[] | Map<CborValue, CborValue>;

export function decodeCbor(buf: Buffer): { value: CborValue; length: number } {
  let pos = 0;
  const MAX_DEPTH = 16;
  const readLen = (info: number): number => {
    if (info < 24) return info;
    if (info === 24) return buf.readUInt8(pos++);
    if (info === 25) { const v = buf.readUInt16BE(pos); pos += 2; return v; }
    if (info === 26) { const v = buf.readUInt32BE(pos); pos += 4; return v; }
    if (info === 27) {
      const v = buf.readBigUInt64BE(pos); pos += 8;
      if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('CBOR length too large');
      return Number(v);
    }
    throw new Error('Indefinite-length CBOR not supported');
  };
  const item = (depth: number): CborValue => {
    if (depth > MAX_DEPTH) throw new Error('CBOR nested too deeply');
    if (pos >= buf.length) throw new Error('CBOR truncated');
    const ib = buf.readUInt8(pos++);
    const major = ib >> 5;
    const info = ib & 31;
    switch (major) {
      case 0: return readLen(info);
      case 1: return -1 - readLen(info);
      case 2: case 3: {
        const n = readLen(info);
        if (pos + n > buf.length) throw new Error('CBOR truncated');
        const b = buf.subarray(pos, pos + n); pos += n;
        return major === 2 ? Buffer.from(b) : b.toString('utf8');
      }
      case 4: {
        const n = readLen(info);
        if (n > 1024) throw new Error('CBOR array too large');
        return Array.from({ length: n }, () => item(depth + 1));
      }
      case 5: {
        const n = readLen(info);
        if (n > 256) throw new Error('CBOR map too large');
        const m = new Map<CborValue, CborValue>();
        for (let i = 0; i < n; i++) { const k = item(depth + 1); m.set(k, item(depth + 1)); }
        return m;
      }
      case 7:
        if (info === 20) return false;
        if (info === 21) return true;
        if (info === 22) return null;
        if (info === 23) return undefined;
        throw new Error('Unsupported CBOR simple/float');
      default:
        throw new Error('Unsupported CBOR type');
    }
  };
  const value = item(0);
  return { value, length: pos };
}

/* ---------------- Authenticator data ---------------- */
export interface AuthData {
  rpIdHash: Buffer;
  userPresent: boolean;
  userVerified: boolean;
  backupEligible: boolean;
  backedUp: boolean;
  signCount: number;
  credential?: { id: Buffer; publicKey: KeyObject; cose: Buffer; aaguid: string };
}

export function parseAuthData(ad: Buffer): AuthData {
  if (ad.length < 37) throw new Error('authenticatorData too short');
  const flags = ad[32]!;
  const out: AuthData = {
    rpIdHash: ad.subarray(0, 32),
    userPresent: !!(flags & 0x01),
    userVerified: !!(flags & 0x04),
    backupEligible: !!(flags & 0x08),
    backedUp: !!(flags & 0x10),
    signCount: ad.readUInt32BE(33),
  };
  if (flags & 0x40) {
    const g = ad.subarray(37, 53).toString('hex');
    const aaguid = `${g.slice(0, 8)}-${g.slice(8, 12)}-${g.slice(12, 16)}-${g.slice(16, 20)}-${g.slice(20)}`;
    let p = 37 + 16; // after the AAGUID
    const idLen = ad.readUInt16BE(p); p += 2;
    if (idLen < 16 || idLen > 1023) throw new Error('Bad credential id length');
    const id = ad.subarray(p, p + idLen); p += idLen;
    const { value, length } = decodeCbor(ad.subarray(p));
    out.credential = { id: Buffer.from(id), publicKey: coseToKey(value), cose: Buffer.from(ad.subarray(p, p + length)), aaguid };
  }
  return out;
}

/** COSE_Key (EC2, P-256, ES256) → Node public key. */
export function coseToKey(cose: CborValue): KeyObject {
  if (!(cose instanceof Map)) throw new Error('COSE key must be a map');
  const kty = cose.get(1), alg = cose.get(3), crv = cose.get(-1), x = cose.get(-2), y = cose.get(-3);
  if (kty !== 2 || alg !== -7 || crv !== 1) throw new Error('Only ES256 (P-256) passkeys are supported');
  if (!Buffer.isBuffer(x) || !Buffer.isBuffer(y) || x.length !== 32 || y.length !== 32) throw new Error('Bad EC point');
  return createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: x.toString('base64url'), y: y.toString('base64url') }, format: 'jwk' });
}

export function publicKeyFromCose(coseBytes: Buffer): KeyObject {
  return coseToKey(decodeCbor(coseBytes).value);
}

/* ---------------- Ceremony checks ---------------- */
export interface RelyingParty { id: string; origin: string; name: string }

function checkClientData(clientDataJSON: Buffer, type: 'webauthn.create' | 'webauthn.get', expectedChallenge: string, rp: RelyingParty) {
  if (clientDataJSON.length > 4096) throw new Error('clientDataJSON too large');
  let cd: { type?: unknown; challenge?: unknown; origin?: unknown; crossOrigin?: unknown };
  try { cd = JSON.parse(clientDataJSON.toString('utf8')); } catch { throw new Error('clientDataJSON is not JSON'); }
  if (cd.type !== type) throw new Error('Wrong ceremony type');
  if (typeof cd.challenge !== 'string' || !safeEqual(cd.challenge, expectedChallenge)) throw new Error('Challenge mismatch');
  if (cd.origin !== rp.origin) throw new Error('Origin mismatch');
  if (cd.crossOrigin === true) throw new Error('Cross-origin ceremony not allowed');
}

function checkAuthFlags(ad: AuthData, rp: RelyingParty) {
  const expected = createHash('sha256').update(rp.id).digest();
  if (!safeEqual(ad.rpIdHash.toString('hex'), expected.toString('hex'))) throw new Error('RP ID mismatch');
  if (!ad.userPresent) throw new Error('User not present');
  if (!ad.userVerified) throw new Error('User not verified');
}

export interface RegistrationResult {
  credentialId: string; // base64url
  publicKeyCose: Buffer;
  signCount: number;
  backedUp: boolean;
  /** Synced (cloud) passkeys can be backed up; a hardware security key cannot. */
  backupEligible: boolean;
  /** Authenticator model id (used for an allow-list of approved hardware keys). */
  aaguid: string;
}

export function verifyRegistration(input: {
  clientDataJSON: Buffer;
  attestationObject: Buffer;
  expectedChallenge: string;
  rp: RelyingParty;
}): RegistrationResult {
  checkClientData(input.clientDataJSON, 'webauthn.create', input.expectedChallenge, input.rp);
  const att = decodeCbor(input.attestationObject).value;
  if (!(att instanceof Map)) throw new Error('Bad attestationObject');
  const authData = att.get('authData');
  if (!Buffer.isBuffer(authData)) throw new Error('Missing authData');
  const ad = parseAuthData(authData);
  checkAuthFlags(ad, input.rp);
  if (!ad.credential) throw new Error('No credential in registration');
  return { credentialId: ad.credential.id.toString('base64url'), publicKeyCose: ad.credential.cose, signCount: ad.signCount, backedUp: ad.backedUp, backupEligible: ad.backupEligible, aaguid: ad.credential.aaguid };
}

export function verifyAssertion(input: {
  clientDataJSON: Buffer;
  authenticatorData: Buffer;
  signature: Buffer;
  expectedChallenge: string;
  rp: RelyingParty;
  publicKeyCose: Buffer;
  storedSignCount: number;
}): { newSignCount: number } {
  checkClientData(input.clientDataJSON, 'webauthn.get', input.expectedChallenge, input.rp);
  const ad = parseAuthData(input.authenticatorData);
  checkAuthFlags(ad, input.rp);
  const signed = Buffer.concat([input.authenticatorData, createHash('sha256').update(input.clientDataJSON).digest()]);
  const ok = cryptoVerify('sha256', signed, { key: publicKeyFromCose(input.publicKeyCose), dsaEncoding: 'der' }, input.signature);
  if (!ok) throw new Error('Bad signature');
  if ((ad.signCount !== 0 || input.storedSignCount !== 0) && ad.signCount <= input.storedSignCount) {
    throw new Error('Signature counter went backwards (possible cloned key)');
  }
  return { newSignCount: ad.signCount };
}
