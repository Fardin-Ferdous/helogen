/**
 * Private storage for document files. Every file is encrypted with its own random AES-256-GCM key
 * before it is written; that key is sealed with the app's field key (bound to the document id) and kept
 * in the database. Storage names are 64 random hex characters: no user input ever reaches a path.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';

export interface BlobStore {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<Buffer | null>;
}

const KEY_RE = /^[a-f0-9]{64}$/;
const check = (key: string) => { if (!KEY_RE.test(key)) throw new Error('Bad storage key'); };

export function newStorageKey(): string { return randomBytes(32).toString('hex'); }

export class MemoryBlobStore implements BlobStore {
  readonly files = new Map<string, Buffer>();
  async put(key: string, data: Buffer) { check(key); this.files.set(key, Buffer.from(data)); }
  async get(key: string) { check(key); return this.files.get(key) ?? null; }
}

/** Files on disk under one private folder (never inside the website's public folder). */
export class FsBlobStore implements BlobStore {
  private readonly root: string;
  constructor(root: string) { this.root = resolve(root); }
  private path(key: string) {
    check(key);
    const p = resolve(join(this.root, key.slice(0, 2), key));
    if (!p.startsWith(this.root + sep)) throw new Error('Bad storage path');
    return p;
  }
  async put(key: string, data: Buffer) {
    const p = this.path(key);
    await mkdir(join(this.root, key.slice(0, 2)), { recursive: true, mode: 0o700 });
    // Write to a temporary name first, so a crash never leaves half a file under the real name.
    const tmp = `${p}.${randomBytes(6).toString('hex')}.tmp`;
    await writeFile(tmp, data, { mode: 0o600, flag: 'wx' });
    await rename(tmp, p);
  }
  async get(key: string) {
    try { return await readFile(this.path(key)); } catch (e) { if ((e as { code?: string }).code === 'ENOENT') return null; throw e; }
  }
}

/** Encrypts a file with a fresh key: returns the stored bytes and the key (to be sealed by the caller). */
export function encryptFile(plain: Buffer, aad: string): { data: Buffer; key: Buffer } {
  const key = randomBytes(32);
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(aad));
  const body = Buffer.concat([c.update(plain), c.final()]);
  return { data: Buffer.concat([Buffer.from('HKF1'), iv, c.getAuthTag(), body]), key };
}

export function decryptFile(stored: Buffer, key: Buffer, aad: string): Buffer {
  if (stored.length < 32 || stored.toString('latin1', 0, 4) !== 'HKF1') throw new Error('Not an encrypted document');
  const d = createDecipheriv('aes-256-gcm', key, stored.subarray(4, 16), { authTagLength: 16 });
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(stored.subarray(16, 32));
  return Buffer.concat([d.update(stored.subarray(32)), d.final()]);
}
