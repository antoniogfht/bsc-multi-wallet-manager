/**
 * The part of `node:crypto` the core uses, for the web version.
 *
 * WebCrypto offers AES-GCM only as asynchronous calls and has no scrypt, so both come from the audited noble
 * libraries. Random numbers come from the browser. A vault written here can be opened by Node.js and the other
 * way round; the tests check that.
 */

import { gcm } from '@noble/ciphers/aes';
import { scryptAsync } from '@noble/hashes/scrypt';

const TAG_LENGTH = 16;

export function randomBytes(size: number): Buffer {
  const out = Buffer.alloc(size);
  crypto.getRandomValues(out);
  return out;
}

export const randomUUID = (): string => crypto.randomUUID();

export interface ScryptOptions {
  N: number;
  r: number;
  p: number;
  maxmem: number;
}

export function scrypt(
  password: string,
  salt: Uint8Array,
  keyLength: number,
  options: ScryptOptions,
  done: (err: Error | null, key: Buffer) => void,
): void {
  scryptAsync(password, salt, { ...options, dkLen: keyLength }).then(
    (key) => done(null, Buffer.from(key.buffer, key.byteOffset, key.length)),
    (err: unknown) => done(err instanceof Error ? err : new Error('scrypt failed'), Buffer.alloc(0)),
  );
}

/** Same calls as the Node.js ciphers, for one single `update`: AES-GCM runs as a whole in `final`. */
class Gcm {
  readonly #key: Uint8Array;
  readonly #iv: Uint8Array;
  readonly #encrypt: boolean;
  #aad: Uint8Array | undefined;
  #input: Uint8Array | null = null;
  #tag: Uint8Array | null = null;

  constructor(algorithm: string, key: Uint8Array, iv: Uint8Array, encrypt: boolean) {
    if (algorithm !== 'aes-256-gcm' || key.length !== 32 || iv.length !== 12) throw new Error('Unsupported cipher');
    this.#key = key;
    this.#iv = iv;
    this.#encrypt = encrypt;
  }

  setAAD(aad: Uint8Array): void {
    this.#aad = aad;
  }

  setAuthTag(tag: Uint8Array): void {
    if (tag.length !== TAG_LENGTH) throw new Error('Invalid authentication tag length');
    this.#tag = tag;
  }

  getAuthTag(): Buffer {
    if (!this.#tag) throw new Error('No authentication tag yet');
    return Buffer.from(this.#tag);
  }

  update(input: Uint8Array): Buffer {
    if (this.#input) throw new Error('Only one update is supported');
    this.#input = input;
    return Buffer.alloc(0);
  }

  final(): Buffer {
    if (!this.#input) throw new Error('No data');
    const cipher = gcm(this.#key, this.#iv, this.#aad);
    if (this.#encrypt) {
      const sealed = cipher.encrypt(this.#input);
      this.#tag = sealed.slice(-TAG_LENGTH);
      return Buffer.from(sealed.buffer, sealed.byteOffset, sealed.length - TAG_LENGTH);
    }
    if (!this.#tag) throw new Error('No authentication tag');
    // Throws when the data, the tag or the additional data was changed.
    const plain = cipher.decrypt(Buffer.concat([this.#input, this.#tag]));
    return Buffer.from(plain.buffer, plain.byteOffset, plain.length);
  }
}

export const createCipheriv = (algorithm: string, key: Uint8Array, iv: Uint8Array): Gcm => new Gcm(algorithm, key, iv, true);
export const createDecipheriv = (algorithm: string, key: Uint8Array, iv: Uint8Array): Gcm => new Gcm(algorithm, key, iv, false);
