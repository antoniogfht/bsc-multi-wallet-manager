/**
 * Prepares the test run for the web version: the core uses the SQLite build and the storage layer of the browser, on a
 * model of the browser's private file system (OPFS).
 *
 * The model keeps two copies of every file, what was written and what was flushed. A simulated power cut keeps only the
 * flushed copy, so these tests also show that a signed transaction is flushed before it is broadcast.
 */

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { SAHPoolUtil, Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { provideSqlite } from '../../browser/shims/sqlite.ts';
import { testDisk } from './rig.ts';

class ModelFile {
  written: Uint8Array;
  flushed: Uint8Array;
  readonly kind = 'file';
  #open = false;

  constructor(content = new Uint8Array(0)) {
    this.written = content;
    this.flushed = content.slice();
  }

  createSyncAccessHandle(): Promise<object> {
    if (this.#open) return Promise.reject(new DOMException('Already open', 'NoModificationAllowedError'));
    this.#open = true;
    return Promise.resolve({
      read: (into: Uint8Array, { at = 0 } = {}): number => {
        const part = this.written.subarray(at, at + into.length);
        into.set(part);
        return part.length;
      },
      write: (from: Uint8Array, { at = 0 } = {}): number => {
        if (at + from.length > this.written.length) this.#resize(at + from.length);
        this.written.set(from, at);
        return from.length;
      },
      truncate: (size: number): void => this.#resize(size),
      getSize: (): number => this.written.length,
      flush: (): void => {
        this.flushed = this.written.slice();
      },
      close: (): void => {
        this.#open = false;
      },
    });
  }

  #resize(size: number): void {
    const next = new Uint8Array(size);
    next.set(this.written.subarray(0, size));
    this.written = next;
  }
}

class ModelFolder {
  readonly kind = 'directory';
  readonly entries = new Map<string, ModelFile | ModelFolder>();

  getDirectoryHandle(name: string): Promise<ModelFolder> {
    return Promise.resolve(this.folder(name));
  }

  getFileHandle(name: string): Promise<ModelFile> {
    const file = (this.entries.get(name) as ModelFile | undefined) ?? new ModelFile();
    this.entries.set(name, file);
    return Promise.resolve(file);
  }

  removeEntry(name: string): Promise<void> {
    this.entries.delete(name);
    return Promise.resolve();
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<[string, ModelFile | ModelFolder]> {
    yield* this.entries;
  }

  folder(name: string): ModelFolder {
    const folder = (this.entries.get(name) as ModelFolder | undefined) ?? new ModelFolder();
    this.entries.set(name, folder);
    return folder;
  }

  /** Everything as it would be after a power cut. */
  afterPowerCut(): ModelFolder {
    const copy = new ModelFolder();
    for (const [name, e] of this.entries) copy.entries.set(name, e.kind === 'file' ? new ModelFile(e.flushed.slice()) : e.afterPowerCut());
    return copy;
  }
}

const root = new ModelFolder();
Object.defineProperty(navigator, 'storage', { value: { getDirectory: () => Promise.resolve(root) } });
Object.assign(globalThis, { FileSystemHandle: ModelFile, FileSystemDirectoryHandle: ModelFolder, FileSystemFileHandle: ModelFile });

// The package gives Node.js a build without the browser storage, so the browser build is loaded by its path.
const dist = resolve(import.meta.dirname, '../../node_modules/@sqlite.org/sqlite-wasm/dist');
const { default: load } = (await import(/* @vite-ignore */ pathToFileURL(join(dist, 'index.mjs')).href)) as {
  default: () => Promise<Sqlite3Static>;
};
// The browser build downloads its WebAssembly file. Node.js cannot fetch file:// addresses, so it is handed over here.
const realFetch = globalThis.fetch;
globalThis.fetch = () =>
  Promise.resolve(new Response(readFileSync(join(dist, 'sqlite3.wasm')), { headers: { 'content-type': 'application/wasm' } }));
const sqlite3 = await load();
globalThis.fetch = realFetch;

const install = (name: string): Promise<SAHPoolUtil> =>
  sqlite3.installOpfsSAHPoolVfs({ name, directory: `/${name}`, initialCapacity: 200, preserveOnInitFailure: true });

const main = await install('main');
const copies = new Map<string, { from: string; files: ModelFolder; pool?: SAHPoolUtil }>();

testDisk.copy = (from, to) => {
  copies.set(to, { from, files: root.folder('main').afterPowerCut() });
};
testDisk.mount = async (dir) => {
  const copy = copies.get(dir);
  if (!copy) throw new Error('This folder was not copied');
  const name = `copy${copies.size}`;
  root.entries.set(name, copy.files);
  copy.pool = await install(name);
};

provideSqlite((path) => {
  if (path === ':memory:') return new sqlite3.oo1.DB(path);
  const copy = copies.get(dirname(path));
  return copy?.pool ? new copy.pool.OpfsSAHPoolDb(path.replace(dirname(path), copy.from)) : new main.OpfsSAHPoolDb(path);
});
