/** Regression tests for issues found in the pre-release security review (no network, no chain). */

import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ROOT_DIR } from '../../server/config.ts';
import { openDb } from '../../server/core/db.ts';
import { AppError } from '../../server/core/errors.ts';
import { looksLikeSecret, parseKeyList } from '../../server/core/keyImport.ts';
import { redact } from '../../server/core/logger.ts';
import { addressFromKey } from '../../server/core/signer.ts';
import { parseUnits } from '../../server/core/units.ts';
import { Vault } from '../../server/core/vault.ts';
import { Services } from '../../server/services.ts';

const FAST_KDF = { name: 'scrypt', N: 2 ** 10, r: 8, p: 1 } as const;
const PASSWORD = 'test-Password-123';
/** The publicly documented Hardhat/Anvil phrase. It protects nothing. */
const SEED = 'test test test test test test test test test test test junk';
const newKey = (): { hex: string; key: Buffer; address: `0x${string}` } => {
  const key = randomBytes(32);
  return { hex: `0x${key.toString('hex')}`, key, address: addressFromKey(key) };
};
const codeOf = async (p: Promise<unknown>): Promise<string> =>
  p.then(
    () => 'no error',
    (e: unknown) => (e instanceof AppError ? e.code : `not an AppError: ${String(e)}`),
  );

describe('wallet import never keeps a seed phrase', () => {
  it.each([
    ['quoted in one column', (k: string, a: string) => `${a},${k},"${SEED}"`],
    ['before the key', (k: string) => `${SEED},${k}`],
    ['one word per column', (k: string) => `${k},${SEED.replaceAll(' ', ',')}`],
    ['24 words with extra spaces', (k: string) => `${k};${SEED}  ${SEED}`],
    ['non-Latin words', (k: string) => `${k},的 一 是 在 不 了 有 和 人 这 中 大`],
  ])('%s: the row is refused and the phrase is not repeated', (_name, row) => {
    const k = newKey();
    const r = parseKeyList(row(k.hex, k.address), { allowPublicTestKeys: false });
    expect(r.keys).toHaveLength(0);
    expect(r.errors).toHaveLength(1);
    expect(JSON.stringify(r)).not.toContain('junk');
  });

  it('with a header row, only a column that is named as a label becomes the label', () => {
    const [a, b] = [newKey(), newKey()];
    const secret = parseKeyList(`address,private_key,password\n${a.address},${a.hex},hunter2\n`, { allowPublicTestKeys: false });
    expect(secret.keys.map((k) => k.label)).toEqual(['']);
    const named = parseKeyList(`password,private_key,label\nhunter2,${b.hex},Cold storage\n`, { allowPublicTestKeys: false });
    expect(named.keys.map((k) => k.label)).toEqual(['Cold storage']);
  });

  it('a long token without spaces is never used as a label', () => {
    const k = newKey();
    const wif = 'L'.padEnd(52, 'x');
    expect(parseKeyList(`${k.hex},${wif}`, { allowPublicTestKeys: false }).keys.map((x) => x.label)).toEqual(['']);
    expect(looksLikeSecret(wif)).toBe(true);
    expect(looksLikeSecret(SEED)).toBe(true);
    expect(looksLikeSecret('Cold storage 1')).toBe(false);
  });

  it('a malformed key on the first line is reported instead of being treated as a header', () => {
    const k = newKey();
    const r = parseKeyList(`${k.hex.slice(0, -1)},wallet 1\n${k.hex}`, { allowPublicTestKeys: false });
    expect(r.errors.map((e) => e.line)).toEqual([1]);
    expect(r.keys).toHaveLength(1);
  });
});

describe('log redaction', () => {
  it('hides a private key that touches other characters', () => {
    const k = newKey();
    const bare = k.hex.slice(2);
    for (const text of [`key_${bare}`, `${bare}zz`, `${bare}${bare}`, `private${k.hex}`, `x${bare.toUpperCase()}y`]) {
      expect(redact(text).toLowerCase(), text.slice(0, 6)).not.toContain(bare.slice(8, 40));
    }
    // Addresses stay readable: they are needed to understand a log line.
    expect(redact(k.address)).toBe(k.address);
  });
});

describe('amount parsing', () => {
  it('does not echo the text back: a key pasted into the wrong box must not reach a message', () => {
    const k = newKey();
    expect(() => parseUnits(k.hex, 18)).toThrow(AppError);
    try {
      parseUnits(k.hex, 18);
    } catch (err) {
      expect((err as Error).message).not.toContain(k.hex.slice(2, 12));
    }
  });
});

describe('vault password throttle', () => {
  const locked = async (now: () => number): Promise<Vault> => {
    const vault = new Vault(openDb(':memory:'), { kdf: FAST_KDF, now });
    const k = newKey();
    vault.addKeys([{ address: k.address, key: k.key }]);
    await vault.enableEncryption(PASSWORD);
    return vault;
  };

  it('also covers "change password" and "turn off encryption"', async () => {
    let now = 1_000_000;
    const vault = await locked(() => now);
    for (let i = 0; i < 5; i++) expect(await codeOf(vault.changePassword('wrong-Password-1', 'next-Password-9'))).toBe('BAD_PASSWORD');
    expect(await codeOf(vault.changePassword(PASSWORD, 'next-Password-9'))).toBe('UNLOCK_THROTTLED');
    expect(await codeOf(vault.disableEncryption(PASSWORD))).toBe('UNLOCK_THROTTLED');
    now += 16_000;
    await vault.changePassword(PASSWORD, 'next-Password-9');
  });

  it('parallel guesses are checked one at a time and cannot outrun the limit', async () => {
    const vault = await locked(() => 1_000_000);
    const codes = await Promise.all(Array.from({ length: 12 }, () => codeOf(vault.unlock('wrong-Password-1'))));
    expect(codes.filter((c) => c === 'BAD_PASSWORD')).toHaveLength(5);
    expect(codes.filter((c) => c === 'UNLOCK_THROTTLED')).toHaveLength(7);
  });
});

describe('vault with damaged data', () => {
  it('reports corruption clearly and leaves no decrypted key behind', async () => {
    const db = openDb(':memory:');
    const vault = new Vault(db, { kdf: FAST_KDF });
    const keys = [newKey(), newKey(), newKey()];
    vault.addKeys(keys.map((k) => ({ address: k.address, key: k.key })));
    await vault.enableEncryption(PASSWORD);
    vault.lock();
    db.prepare('UPDATE vault_entries SET data = ? WHERE rowid = (SELECT MAX(rowid) FROM vault_entries)').run(Buffer.alloc(32, 7));

    const opened: Buffer[] = [];
    const concat = vi.spyOn(Buffer, 'concat').mockImplementation((list) => {
      const out = Buffer.from(list.flatMap((b) => [...b]));
      if (out.length === 32) opened.push(out);
      return out;
    });
    const code = await codeOf(vault.unlock(PASSWORD));
    concat.mockRestore();
    expect(code).toBe('VAULT_CORRUPT');
    expect(vault.locked).toBe(true);
    expect(opened.length).toBeGreaterThanOrEqual(2);
    for (const b of opened) expect(b.every((x) => x === 0)).toBe(true);
  });
});

describe('auto-lock', () => {
  afterEach(() => vi.useRealTimers());

  it('also locks an open encrypted vault that currently holds no private key', async () => {
    const services = new Services(
      {
        port: 0,
        dataDir: '',
        webDir: '',
        localRpcUrl: 'http://127.0.0.1:1',
        envRpcUrls: { 56: [], 97: [] },
        envApiKeys: { moralis: null, ankr: null, nodereal: null, binplorer: null },
      },
      { dbPath: ':memory:', vault: { kdf: FAST_KDF } },
    );
    services.updateSettings({ ...services.settings.get(), activeChainId: 31337, security: { autoLockMinutes: 1 } });
    await services.vault.enableEncryption(PASSWORD);
    services.vault.setSecret('indexer:moralis', 'api-key-value');
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    services.touch();
    services.startBackground();
    vi.advanceTimersByTime(70_000);
    vi.useRealTimers();
    await new Promise((r) => setTimeout(r, 50));
    expect(services.vault.locked).toBe(true);
    expect(services.vault.getSecret('indexer:moralis')).toBeNull();
    await services.close();
  });
});

describe('unexpected crash of the process', () => {
  it('logs through the redaction filter and exits instead of printing raw error data', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bmw-crashlog-'));
    const { hex } = newKey();
    const bomb = `data:text/javascript,setTimeout(()=>{throw new Error("boom ${hex}")},1500)`;
    const child = spawn(process.execPath, ['--import', bomb, 'server/index.ts'], {
      cwd: ROOT_DIR,
      env: { ...process.env, DATA_DIR: dir, LOCAL_RPC_URL: 'http://127.0.0.1:1', PORT: '39417' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (d: Buffer) => (output += d.toString()));
    child.stderr.on('data', (d: Buffer) => (output += d.toString()));
    const [code] = (await once(child, 'exit')) as [number];
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
    expect(code).toBe(1);
    expect(output).toContain('boom');
    expect(output).not.toContain(hex.slice(2, 40));
  }, 20_000);
});
