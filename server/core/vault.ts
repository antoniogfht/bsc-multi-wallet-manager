/**
 * Private key vault.
 *
 * - Keys live in RAM as Buffers and are overwritten with zeros when the wallets are locked.
 * - By default NOTHING is written to disk (temporary session).
 * - When the user chooses to set a password, each key is encrypted with AES-256-GCM using a random
 *   data key; the data key is wrapped with a key derived from the password through scrypt.
 */

import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto';
import type { ScryptOptions } from 'node:crypto';
import { MIN_PASSWORD_LENGTH } from '../../shared/constants.ts';
import type { Address, VaultStatus } from '../../shared/types.ts';
import { transaction } from './db.ts';
import type { Db } from './db.ts';
import { AppError } from './errors.ts';
import { addressFromKey } from './signer.ts';

const VERSION = 1;
const KEY_LEN = 32;
const IV_LEN = 12;

interface KdfParams {
  name: 'scrypt';
  N: number;
  r: number;
  p: number;
}

const DEFAULT_KDF: KdfParams = { name: 'scrypt', N: 2 ** 17, r: 8, p: 1 };

interface Sealed {
  iv: Uint8Array;
  tag: Uint8Array;
  data: Uint8Array;
}

function deriveKey(password: string, salt: Uint8Array, kdf: KdfParams): Promise<Buffer> {
  const options: ScryptOptions = { N: kdf.N, r: kdf.r, p: kdf.p, maxmem: 256 * kdf.N * kdf.r };
  return new Promise((resolve, reject) => {
    scrypt(password.normalize('NFKC'), salt, KEY_LEN, options, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
}

function seal(key: Uint8Array, plain: Uint8Array, aad: string): Sealed {
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad));
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  return { iv, tag: cipher.getAuthTag(), data };
}

function open(key: Uint8Array, box: Sealed, aad: string): Buffer {
  const decipher = createDecipheriv('aes-256-gcm', key, box.iv, { authTagLength: 16 });
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(box.tag);
  return Buffer.concat([decipher.update(box.data), decipher.final()]);
}

type EntryKind = 'key' | 'secret';
/** Binds the ciphertext to its kind and address: swapping two rows in the database is detected. */
const entryAad = (kind: EntryKind, id: string): string => `bmw:v${VERSION}:${kind}:${id}`;
const WRAP_AAD = `bmw:v${VERSION}:data-key`;

export interface VaultOptions {
  kdf?: KdfParams;
  now?: () => number;
}

export class Vault {
  readonly #db: Db;
  readonly #kdf: KdfParams;
  readonly #now: () => number;
  readonly #keys = new Map<Address, Buffer>();
  readonly #secrets = new Map<string, string>();
  #dek: Buffer | null = null;
  #failures = 0;
  #blockedUntil = 0;
  /** One password attempt at a time: parallel attempts would pass the limit and use 128 MB of RAM each. */
  #attempt: Promise<unknown> = Promise.resolve();

  constructor(db: Db, options: VaultOptions = {}) {
    this.#db = db;
    this.#kdf = options.kdf ?? DEFAULT_KDF;
    this.#now = options.now ?? Date.now;
  }

  get encrypted(): boolean {
    return this.#db.prepare('SELECT 1 AS x FROM vault_meta WHERE id = 1').get() !== undefined;
  }

  get locked(): boolean {
    return this.encrypted && this.#dek === null;
  }

  status(autoLockAt: number | null): VaultStatus {
    return {
      encrypted: this.encrypted,
      locked: this.locked,
      keysInMemory: this.#keys.size,
      autoLockAt: this.#keys.size > 0 || this.#dek ? autoLockAt : null,
      unlockBlockedUntil: this.#blockedUntil > this.#now() ? this.#blockedUntil : null,
    };
  }

  has(address: Address): boolean {
    return this.#keys.has(address);
  }

  get size(): number {
    return this.#keys.size;
  }

  /** Loads keys into RAM (and into the encrypted vault when it is on). The vault takes ownership of the Buffers. */
  addKeys(entries: { address: Address; key: Buffer }[]): void {
    if (this.locked) throw new AppError('VAULT_LOCKED', 'Unlock the vault before adding keys', 423);
    const dek = this.#dek;
    if (dek) {
      transaction(this.#db, () => {
        for (const e of entries) this.#writeEntry(dek, 'key', e.address, e.key);
      });
    }
    for (const e of entries) {
      this.#keys.get(e.address)?.fill(0);
      this.#keys.set(e.address, e.key);
    }
  }

  removeKeys(addresses: Address[]): void {
    const del = this.#db.prepare("DELETE FROM vault_entries WHERE kind = 'key' AND id = ?");
    transaction(this.#db, () => {
      for (const a of addresses) del.run(a);
    });
    for (const a of addresses) {
      this.#keys.get(a)?.fill(0);
      this.#keys.delete(a);
    }
    this.#checkpoint();
  }

  /**
   * Lends the key to `fn` for signing. The key is never returned; `fn` must be synchronous, so the key
   * cannot be kept across an await.
   */
  withKey<T>(address: Address, fn: (key: Uint8Array) => T): T {
    const key = this.#keys.get(address);
    if (!key) {
      throw new AppError('KEY_MISSING', "This wallet's private key is not in memory. Unlock the vault or import it again.", 423);
    }
    return fn(key);
  }

  getSecret(name: string): string | null {
    return this.#secrets.get(name) ?? null;
  }

  setSecret(name: string, value: string | null): void {
    if (this.locked) throw new AppError('VAULT_LOCKED', 'Unlock the vault before changing API keys', 423);
    if (value === null) {
      this.#db.prepare("DELETE FROM vault_entries WHERE kind = 'secret' AND id = ?").run(name);
      this.#secrets.delete(name);
      this.#checkpoint();
      return;
    }
    if (this.#dek) this.#writeEntry(this.#dek, 'secret', name, Buffer.from(value, 'utf8'));
    this.#secrets.set(name, value);
  }

  /** Turns on encrypted storage. Called only when the user asks for it. */
  async enableEncryption(password: string): Promise<void> {
    if (this.encrypted) throw new AppError('VAULT_EXISTS', 'An encrypted vault already exists');
    checkPassword(password);
    const dek = randomBytes(KEY_LEN);
    const wrapped = await this.#wrap(dek, password);
    if (this.encrypted) throw new AppError('VAULT_EXISTS', 'An encrypted vault already exists');
    transaction(this.#db, () => {
      this.#saveMeta(wrapped);
      for (const [address, key] of this.#keys) this.#writeEntry(dek, 'key', address, key);
      for (const [name, value] of this.#secrets) {
        this.#writeEntry(dek, 'secret', name, Buffer.from(value, 'utf8'));
      }
    });
    this.#dek = dek;
  }

  async unlock(password: string): Promise<number> {
    const dek = await this.#unwrap(password);
    const keys: { address: Address; key: Buffer }[] = [];
    const secrets: [string, string][] = [];
    const rows = this.#db.prepare('SELECT kind, id, iv, tag, data FROM vault_entries').all() as unknown as ({
      kind: EntryKind;
      id: string;
    } & Sealed)[];
    for (const row of rows) {
      const plain = this.#openEntry(dek, row);
      if (!plain) {
        for (const k of keys) k.key.fill(0);
        dek.fill(0);
        throw new AppError('VAULT_CORRUPT', `Vault data is corrupted at ${row.id}`, 500);
      }
      if (row.kind === 'key') keys.push({ address: row.id as Address, key: plain });
      else {
        secrets.push([row.id, plain.toString('utf8')]);
        plain.fill(0);
      }
    }
    this.#wipeMemory();
    this.#dek = dek;
    for (const k of keys) this.#keys.set(k.address, k.key);
    for (const [name, value] of secrets) this.#secrets.set(name, value);
    return keys.length;
  }

  /** Removes every private key (and the data key) from RAM. */
  lock(): void {
    const keepSecrets = !this.encrypted;
    const saved = keepSecrets ? new Map(this.#secrets) : null;
    this.#wipeMemory();
    // In a temporary session, RPC API keys are not private keys and could not be loaded again from anywhere.
    if (saved) for (const [k, v] of saved) this.#secrets.set(k, v);
  }

  async changePassword(current: string, next: string): Promise<void> {
    checkPassword(next);
    const dek = await this.#unwrap(current);
    try {
      const wrapped = await this.#wrap(dek, next);
      // The vault may have been deleted while waiting: never recreate the header of a vault that is gone.
      if (!this.encrypted) throw new AppError('NO_VAULT', 'No encrypted vault has been created');
      this.#saveMeta(wrapped);
    } finally {
      dek.fill(0);
    }
    this.#checkpoint();
  }

  /** Deletes the encrypted vault from disk. Open keys stay in RAM until the wallets are locked. */
  async disableEncryption(password: string): Promise<void> {
    const dek = await this.#unwrap(password);
    dek.fill(0);
    this.destroyStorage();
  }

  /** Deletes the encrypted vault without the password (forgotten password). Cannot be undone. */
  destroyStorage(): void {
    transaction(this.#db, () => {
      this.#db.exec('DELETE FROM vault_entries');
      this.#db.exec('DELETE FROM vault_meta');
    });
    this.#dek?.fill(0);
    this.#dek = null;
    this.#checkpoint();
  }

  async #wrap(dek: Buffer, password: string): Promise<Sealed & { salt: Uint8Array }> {
    const salt = randomBytes(32);
    const kek = await deriveKey(password, salt, this.#kdf);
    try {
      return { salt, ...seal(kek, dek, WRAP_AAD) };
    } finally {
      kek.fill(0);
    }
  }

  /** Returns null when the ciphertext was modified, or the decrypted key does not belong to the stored address. */
  #openEntry(dek: Uint8Array, row: { kind: EntryKind; id: string } & Sealed): Buffer | null {
    let plain: Buffer;
    try {
      plain = open(dek, row, entryAad(row.kind, row.id));
    } catch {
      return null;
    }
    if (row.kind !== 'key' || addressFromKey(plain) === row.id) return plain;
    plain.fill(0);
    return null;
  }

  #unwrap(password: string): Promise<Buffer> {
    const run = this.#attempt.then(() => this.#tryPassword(password));
    this.#attempt = run.catch(() => undefined);
    return run;
  }

  async #tryPassword(password: string): Promise<Buffer> {
    const now = this.#now();
    if (now < this.#blockedUntil) {
      const wait = Math.ceil((this.#blockedUntil - now) / 1000);
      throw new AppError('UNLOCK_THROTTLED', `Too many wrong passwords. Try again in ${wait} s.`, 429);
    }
    const meta = this.#db
      .prepare('SELECT kdf, salt, iv, tag, wrapped_key AS data FROM vault_meta WHERE id = 1')
      .get() as unknown as ({ kdf: string; salt: Uint8Array } & Sealed) | undefined;
    if (!meta) throw new AppError('NO_VAULT', 'No encrypted vault has been created');
    const kek = await deriveKey(password, meta.salt, JSON.parse(meta.kdf) as KdfParams);
    try {
      const dek = open(kek, meta, WRAP_AAD);
      this.#failures = 0;
      this.#blockedUntil = 0;
      return dek;
    } catch {
      this.#failures += 1;
      if (this.#failures >= 5) {
        const seconds = Math.min(15 * 2 ** (this.#failures - 5), 900);
        this.#blockedUntil = this.#now() + seconds * 1000;
      }
      throw new AppError('BAD_PASSWORD', 'Wrong password', 401);
    } finally {
      kek.fill(0);
    }
  }

  #saveMeta(w: Sealed & { salt: Uint8Array }): void {
    this.#db
      .prepare(
        `INSERT OR REPLACE INTO vault_meta (id, version, kdf, salt, iv, tag, wrapped_key)
         VALUES (1, ?, ?, ?, ?, ?, ?)`,
      )
      .run(VERSION, JSON.stringify(this.#kdf), w.salt, w.iv, w.tag, w.data);
  }

  #writeEntry(dek: Buffer, kind: EntryKind, id: string, plain: Uint8Array): void {
    const box = seal(dek, plain, entryAad(kind, id));
    this.#db
      .prepare('INSERT OR REPLACE INTO vault_entries (kind, id, iv, tag, data) VALUES (?, ?, ?, ?, ?)')
      .run(kind, id, box.iv, box.tag, box.data);
  }

  #wipeMemory(): void {
    for (const key of this.#keys.values()) key.fill(0);
    this.#keys.clear();
    this.#secrets.clear();
    this.#dek?.fill(0);
    this.#dek = null;
  }

  /** Merges the WAL into the main file, so the deleted ciphertext does not stay in the -wal file. */
  #checkpoint(): void {
    this.#db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  }
}

export function checkPassword(password: string): void {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new AppError('WEAK_PASSWORD', `The password must have at least ${MIN_PASSWORD_LENGTH} characters`);
  }
  if (new Set(password).size < 5) throw new AppError('WEAK_PASSWORD', 'The password is too simple');
}
