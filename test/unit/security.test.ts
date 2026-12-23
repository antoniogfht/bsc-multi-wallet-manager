import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseTransaction, recoverTransactionAddress } from 'viem';
import type { TransactionSerializedLegacy } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { describe, expect, it } from 'vitest';
import { openDb } from '../../server/core/db.ts';
import { safeCell, toCsv, toXlsx } from '../../server/core/exporter.ts';
import { parseKeyList } from '../../server/core/keyImport.ts';
import { redact } from '../../server/core/logger.ts';
import { assertRpcUrl, classifyReject } from '../../server/core/rpc.ts';
import { addressFromKey, signLegacyTx } from '../../server/core/signer.ts';
import { Vault } from '../../server/core/vault.ts';
import { looksSuspicious } from '../../server/core/portfolio.ts';

/** A light KDF to keep tests fast; the real parameters are checked separately below. */
const FAST_KDF = { name: 'scrypt', N: 2 ** 10, r: 8, p: 1 } as const;
const PASSWORD = 'test-Password-123';
const newKey = (): { hex: `0x${string}`; key: Buffer; address: `0x${string}` } => {
  const key = randomBytes(32);
  return { hex: `0x${key.toString('hex')}`, key, address: addressFromKey(key) };
};

describe('signing transactions from bytes', () => {
  it('gives exactly the same result as viem', async () => {
    for (let i = 0; i < 20; i++) {
      const { hex, key, address } = newKey();
      const account = privateKeyToAccount(hex);
      expect(address).toBe(account.address);
      const tx = {
        chainId: 56,
        nonce: i,
        gasPrice: 50_000_000n,
        gas: 21_000n,
        to: '0x000000000000000000000000000000000000dEaD' as const,
        value: BigInt(i) * 10n ** 15n,
        data: '0x' as const,
      };
      const mine = signLegacyTx(tx, key);
      expect(mine.raw).toBe(await account.signTransaction({ type: 'legacy', ...tx }));
      expect(await recoverTransactionAddress({ serializedTransaction: mine.raw as TransactionSerializedLegacy })).toBe(address);
      expect(parseTransaction(mine.raw).chainId).toBe(56);
    }
  });
});

describe('import private key', () => {
  it('accepts keys with or without 0x and CSV with labels, ignores blank lines and the header', () => {
    const [a, b, c] = [newKey(), newKey(), newKey()];
    const text = `\uFEFFlabel,address,private_key\r\nCafé 1,${a.address},${a.hex}\r\n\r\n${b.hex.slice(2)}\n"${c.hex}";Cold storage\n`;
    const r = parseKeyList(text, { allowPublicTestKeys: false });
    expect(r.errors).toEqual([]);
    expect(r.keys.map((k) => k.address)).toEqual([a.address, b.address, c.address]);
    expect(r.keys.map((k) => k.label)).toEqual(['Café 1', '', 'Cold storage']);
  });

  it('finds duplicates, even when written differently', () => {
    const a = newKey();
    const r = parseKeyList(`${a.hex}\n${a.hex.slice(2).toUpperCase()}`, { allowPublicTestKeys: false });
    expect(r.keys).toHaveLength(1);
    expect(r.duplicates).toEqual([a.address]);
  });

  it('reports the right kind of error and never repeats sensitive content', () => {
    const a = newKey();
    const other = newKey();
    const seed = 'test test test test test test test test test test test junk';
    const lines = [
      a.address,
      seed,
      a.hex.slice(0, -2),
      `0x${'0'.repeat(64)}`,
      `0x${'f'.repeat(64)}`,
      `${a.hex},${a.hex}`,
      `${other.address},${a.hex}`,
    ];
    const r = parseKeyList(lines.join('\n'), { allowPublicTestKeys: false });
    expect(r.keys).toHaveLength(0);
    expect(r.errors.map((e) => e.line)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    const messages = JSON.stringify(r.errors);
    expect(messages).toContain('a wallet address, not a private key');
    expect(messages).toContain('seed phrase');
    expect(messages).toContain('this line has 62');
    expect(messages).toContain('does not match the private key');
    expect(messages).not.toContain(a.hex.slice(2, 20));
    expect(messages).not.toContain('junk');
  });

  it('refuses public private keys on Mainnet', () => {
    const anvil0 = 'ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
    const one = '1'.padStart(64, '0');
    expect(parseKeyList(`${anvil0}\n${one}`, { allowPublicTestKeys: false }).errors).toHaveLength(2);
    expect(parseKeyList(anvil0, { allowPublicTestKeys: true }).keys).toHaveLength(1);
  });
});

describe('key vault', () => {
  const withDb = async (fn: (path: string, dir: string) => Promise<void>): Promise<void> => {
    const dir = mkdtempSync(join(tmpdir(), 'bmw-vault-'));
    try {
      await fn(join(dir, 'app.db'), dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const diskBytes = (dir: string): Buffer => Buffer.concat(readdirSync(dir).map((f) => readFileSync(join(dir, f))));

  it('writes no form of the key to disk by default', async () => {
    await withDb(async (path, dir) => {
      const db = openDb(path);
      const vault = new Vault(db, { kdf: FAST_KDF });
      const k = newKey();
      const copy = Buffer.from(k.key);
      vault.addKeys([{ address: k.address, key: k.key }]);
      expect(db.prepare('SELECT COUNT(*) AS n FROM vault_entries').get()).toEqual({ n: 0 });
      const disk = diskBytes(dir);
      expect(disk.includes(copy)).toBe(false);
      expect(disk.includes(copy.toString('hex'))).toBe(false);
      db.close();
    });
  });

  it('encrypts, reopens after a restart, and the disk contains no plaintext', async () => {
    await withDb(async (path, dir) => {
      let db = openDb(path);
      let vault = new Vault(db, { kdf: FAST_KDF });
      const keys = [newKey(), newKey()];
      const copies = keys.map((k) => Buffer.from(k.key));
      vault.addKeys([{ address: keys[0]!.address, key: keys[0]!.key }]);
      vault.setSecret('indexer:ankr', 'my-secret-api-key');
      await vault.enableEncryption(PASSWORD);
      vault.addKeys([{ address: keys[1]!.address, key: keys[1]!.key }]);
      db.close();

      const disk = diskBytes(dir);
      for (const c of copies) {
        expect(disk.includes(c)).toBe(false);
        expect(disk.includes(c.toString('hex'))).toBe(false);
      }
      expect(disk.includes('my-secret-api-key')).toBe(false);
      expect(disk.includes(PASSWORD)).toBe(false);

      db = openDb(path);
      vault = new Vault(db, { kdf: FAST_KDF });
      expect(vault.locked).toBe(true);
      expect(vault.has(keys[0]!.address)).toBe(false);
      await expect(vault.unlock('wrong-password-123')).rejects.toThrow(/Wrong password/);
      expect(await vault.unlock(PASSWORD)).toBe(2);
      expect(vault.withKey(keys[1]!.address, (k) => Buffer.from(k))).toEqual(copies[1]);
      expect(vault.getSecret('indexer:ankr')).toBe('my-secret-api-key');
      db.close();
    });
  });

  it('locking overwrites the keys in memory with zeros', async () => {
    const vault = new Vault(openDb(':memory:'), { kdf: FAST_KDF });
    const k = newKey();
    vault.addKeys([{ address: k.address, key: k.key }]);
    vault.lock();
    expect(k.key.every((b) => b === 0)).toBe(true);
    expect(vault.size).toBe(0);
    expect(() => vault.withKey(k.address, () => 1)).toThrow(/not in memory/);
  });

  it('deleting a wallet also deletes its key from RAM and from the encrypted vault', async () => {
    const db = openDb(':memory:');
    const vault = new Vault(db, { kdf: FAST_KDF });
    const k = newKey();
    vault.addKeys([{ address: k.address, key: k.key }]);
    await vault.enableEncryption(PASSWORD);
    vault.removeKeys([k.address]);
    expect(k.key.every((b) => b === 0)).toBe(true);
    expect(db.prepare('SELECT COUNT(*) AS n FROM vault_entries').get()).toEqual({ n: 0 });
  });

  it('detects ciphertext swapped between two wallets', async () => {
    const db = openDb(':memory:');
    const vault = new Vault(db, { kdf: FAST_KDF });
    const [a, b] = [newKey(), newKey()];
    vault.addKeys([a, b].map((k) => ({ address: k.address, key: k.key })));
    await vault.enableEncryption(PASSWORD);
    vault.lock();
    db.prepare("UPDATE vault_entries SET id = 'tam' WHERE id = ?").run(a.address);
    db.prepare('UPDATE vault_entries SET id = ? WHERE id = ?').run(a.address, b.address);
    db.prepare("UPDATE vault_entries SET id = ? WHERE id = 'tam'").run(b.address);
    await expect(vault.unlock(PASSWORD)).rejects.toThrow();
    expect(vault.size).toBe(0);
  });

  it('changes the password and limits password guessing', async () => {
    let now = 1_000_000;
    const vault = new Vault(openDb(':memory:'), { kdf: FAST_KDF, now: () => now });
    const k = newKey();
    vault.addKeys([{ address: k.address, key: k.key }]);
    await vault.enableEncryption(PASSWORD);
    await vault.changePassword(PASSWORD, 'new-Password-456');
    vault.lock();
    for (let i = 0; i < 5; i++) await expect(vault.unlock(PASSWORD)).rejects.toThrow(/Wrong password/);
    await expect(vault.unlock('new-Password-456')).rejects.toThrow(/Try again in/);
    now += 16_000;
    expect(await vault.unlock('new-Password-456')).toBe(1);
  });

  it('refuses weak passwords', async () => {
    const vault = new Vault(openDb(':memory:'), { kdf: FAST_KDF });
    await expect(vault.enableEncryption('ngan')).rejects.toThrow(/at least/);
    await expect(vault.enableEncryption('aaaaaaaaaaaa')).rejects.toThrow(/too simple/);
  });

  it('the default scrypt parameters are strong enough', async () => {
    const db = openDb(':memory:');
    await new Vault(db).enableEncryption(PASSWORD);
    const row = db.prepare('SELECT kdf FROM vault_meta').get() as { kdf: string };
    expect(JSON.parse(row.kdf)).toEqual({ name: 'scrypt', N: 131_072, r: 8, p: 1 });
  });
});

describe('log filter', () => {
  it('hides private keys and API keys in URLs', () => {
    const k = newKey();
    const line = redact(`error with ${k.hex} and ${k.hex.slice(2)} at https://rpc.example.com/v1/API_KEY_123?x=1`);
    expect(line).not.toContain(k.hex.slice(2, 40));
    expect(line).not.toContain('API_KEY_123');
    expect(line).toContain('rpc.example.com');
  });
});

describe('RPC URLs', () => {
  it('accepts only https, or http on this computer', () => {
    expect(assertRpcUrl('https://bsc.example.com/key')).toContain('https://');
    expect(assertRpcUrl('http://127.0.0.1:8545')).toContain('127.0.0.1');
    for (const bad of ['http://bsc.example.com', 'ftp://x', 'file:///c:/', 'not-a-url', 'https://u:p@x.com']) {
      expect(() => assertRpcUrl(bad), bad).toThrow();
    }
  });
});

describe('classifying broadcast errors', () => {
  it('recognises the messages of geth and anvil', () => {
    expect(classifyReject('nonce too low: next nonce 5, tx nonce 4')).toBe('nonce_too_low');
    expect(classifyReject('replacement transaction underpriced')).toBe('replacement');
    expect(classifyReject('insufficient funds for gas * price + value')).toBe('insufficient_funds');
    expect(classifyReject('transaction underpriced: gas tip cap 1, minimum needed 50000000')).toBe('underpriced');
    // The same refusals in the words of Nethermind.
    expect(classifyReject('OldNonce, Current nonce: 5, nonce of rejected tx: 4')).toBe('nonce_too_low');
    expect(classifyReject('InsufficientFunds, Account balance: 0, cumulative cost: 21000')).toBe('insufficient_funds');
    expect(classifyReject('FeeTooLow, MaxFeePerGas too low')).toBe('underpriced');
    expect(classifyReject('something else')).toBe('other');
  });
});

describe('file export', () => {
  it('disarms formulas in token names', () => {
    expect(safeCell('=HYPERLINK("http://x")')).toBe('\'=HYPERLINK("http://x")');
    expect(safeCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(safeCell('-12.5')).toBe('-12.5');
    expect(safeCell('USDT')).toBe('USDT');
  });

  it('CSV has a BOM and is escaped correctly', () => {
    const csv = toCsv([['a"b', 'x,y', 'new\nline']]).toString('utf8');
    expect(csv).toBe('\uFEFF"a""b","x,y","new\nline"\r\n');
  });

  it('XLSX is a valid ZIP file with escaped content', () => {
    const buf = toXlsx('Balances', [['Wallet', 'Token'], ['0xabc', '<script>&"']]);
    expect(buf.readUInt32LE(0)).toBe(0x04034b50);
    expect(buf.readUInt32LE(buf.length - 22)).toBe(0x06054b50);
    expect(buf.includes('&lt;script&gt;&amp;&quot;')).toBe(true);
  });
});

describe('suspicious tokens', () => {
  it('flags bait tokens but not real ones', () => {
    expect(looksSuspicious('Visit usdt-claim.com to claim', 'USDT')).toBe(true);
    expect(looksSuspicious('$1000 Voucher', 'https://t.me/x')).toBe(true);
    expect(looksSuspicious('Tether USD', 'USDT')).toBe(false);
    expect(looksSuspicious('PancakeSwap Token', 'CAKE')).toBe(false);
    expect(looksSuspicious('yearn.finance', 'YFI')).toBe(false);
  });
});
