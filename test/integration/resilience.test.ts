/** RPC failures, power cuts and protection against duplicates. These are the cases where money is lost most easily. */

import { rmSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { transferData } from '../../server/core/chain.ts';
import { RpcPool } from '../../server/core/rpc.ts';
import type { Address } from '../../shared/types.ts';
import { newWallet, newWallets, Rig, until } from '../helpers/rig.ts';
import type { TestWallet } from '../helpers/rig.ts';
import { BNB, FaultyRpc, GWEI, TestChain } from '../helpers/testchain.ts';

const USDT = 10n ** 18n;
let chain: TestChain;
let proxy: FaultyRpc;
let rig: Rig;
let usdt: Address;
let dest: TestWallet;
let w: TestWallet;
const crashDirs: string[] = [];

beforeAll(async () => {
  chain = await TestChain.start();
  usdt = await chain.deploy('TestToken', ['Tether USD', 'USDT', 18]);
});
afterAll(async () => {
  await chain.stop();
  for (const d of crashDirs) rmSync(d, { recursive: true, force: true });
});
beforeEach(async () => {
  proxy = await FaultyRpc.start(chain.url);
  rig = new Rig(chain, proxy.url);
  dest = newWallet();
  w = newWallet();
  await rig.setupMaster();
  rig.importWallets([w]);
  await chain.mint(usdt, w.address, 100n * USDT);
});
afterEach(async () => {
  proxy.intercept = () => 'pass';
  await rig.dispose();
  await proxy.stop();
});

const isSend = (c: { method: string }): boolean => c.method === 'eth_sendRawTransaction';

describe('broadcast with an unknown result', () => {
  it('the node receives the transaction but does not answer: tracks it by hash and never sends a second one', async () => {
    proxy.intercept = (c) => (isSend(c) ? 'swallow' : 'pass');
    const plan = await rig.plan(usdt, [w], dest.address, { mode: 'fixed', fixedAmount: 10n * USDT });
    const job = await rig.execute(plan.id);
    expect(job.status).toBe('completed');
    // Fixed amount: a duplicate would show up at once in the destination balance.
    expect(await chain.tokenBalance(usdt, dest.address)).toBe(10n * USDT);
    expect(await chain.txCount(w.address)).toBe(2);
    expect(await chain.txCount(rig.master.address)).toBe(1);
  });

  it('the first broadcast is lost: broadcasts that same transaction again', async () => {
    let drops = 0;
    proxy.intercept = (c) => (isSend(c) && drops++ === 0 ? 'hang' : 'pass');
    const plan = await rig.plan(usdt, [w], dest.address, { mode: 'fixed', fixedAmount: 10n * USDT });
    const job = await rig.execute(plan.id);
    expect(job.status).toBe('completed');
    expect(await chain.tokenBalance(usdt, dest.address)).toBe(10n * USDT);
    expect(job.items[0]?.txs).toHaveLength(3);
  });

  it('running out of waiting time means Pending, not Failed; continues when a result arrives later', async () => {
    rig.configure({ batch: { receiptTimeoutSec: 15 } });
    let hideReceipts = false;
    proxy.intercept = (c) => {
      if (hideReceipts && c.method === 'eth_getTransactionReceipt') return { result: null };
      if (hideReceipts && c.method === 'eth_getTransactionCount') return { result: '0x0' };
      return 'pass';
    };
    await chain.setBalance(w.address, BNB / 100n);
    const plan = await rig.plan(usdt, [w], dest.address, { mode: 'fixed', fixedAmount: 10n * USDT });
    hideReceipts = true;
    const waiting = await rig.execute(plan.id);
    expect(waiting.status).toBe('partial');
    expect(waiting.items[0]).toMatchObject({ status: 'pending', transferState: 'running' });
    expect(await chain.tokenBalance(usdt, dest.address)).toBe(10n * USDT);

    hideReceipts = false;
    await rig.services.engine.reconcile();
    expect(rig.item(plan.id, w)).toMatchObject({ status: 'queued', transferState: 'success' });
    rig.services.engine.resume(plan.id);
    await rig.services.engine.idle();
    expect(rig.job(plan.id).status).toBe('completed');
    expect(await chain.tokenBalance(usdt, dest.address)).toBe(10n * USDT);
    expect(await chain.balance(w.address)).toBe(0n);
  });
});

describe('the nonce is taken by a transaction from outside the app', () => {
  it('concludes "unknown", stops and makes the user confirm before sending again', async () => {
    await chain.setBalance(w.address, BNB / 100n);
    const plan = await rig.plan(usdt, [w], dest.address, { mode: 'fixed', fixedAmount: 10n * USDT });
    proxy.intercept = (c) => (isSend(c) ? 'hang' : 'pass');
    rig.services.engine.start(plan.id);
    await until(() => rig.services.store.unresolvedTxs({ from: w.address }).length > 0, 'the transaction to be signed');
    // Meanwhile the user sends BNB from this wallet with MetaMask and uses nonce 0.
    await chain.sendAs(w.address, newWallet().address, '0x', 1n);
    await rig.services.engine.idle();

    expect(rig.item(plan.id, w)).toMatchObject({ status: 'review', transferState: 'unknown', sweepState: 'skipped' });
    proxy.intercept = () => 'pass';
    expect(() => rig.services.engine.retry(plan.id, null, false)).toThrow(/block explorer/);
    rig.services.engine.retry(plan.id, null, true);
    await rig.services.engine.idle();
    expect(rig.job(plan.id).status).toBe('completed');
    expect(await chain.tokenBalance(usdt, dest.address)).toBe(10n * USDT);
  });
});

describe('power cut halfway', () => {
  /** Takes a disk snapshot right when a transaction of type `purpose` is sent to the node, then abandons the old process. */
  async function crashWhenSending(
    planId: string,
    purpose: 'fund' | 'transfer' | 'sweep',
    reachesNode: boolean,
  ): Promise<void> {
    let dir: string | null = null;
    proxy.intercept = (c) => {
      if (dir) return 'hang';
      if (!isSend(c)) return 'pass';
      const signed = rig.services.store.unresolvedTxs().find((t) => t.status === 'signed');
      if (signed?.purpose !== purpose) return 'pass';
      dir = rig.snapshotDisk();
      return reachesNode ? 'swallow' : 'hang';
    };
    rig.services.engine.start(planId);
    await until(() => dir !== null, `the ${purpose} to be sent`);
    await new Promise((r) => setTimeout(r, 200));
    const old = rig.services;
    crashDirs.push(dir as unknown as string);
    await rig.rebootFrom(dir as unknown as string, chain.url);
    await old.close();
  }

  it.each([
    ['fund', false],
    ['fund', true],
    ['transfer', false],
    ['transfer', true],
    ['sweep', false],
    ['sweep', true],
  ] as const)('closed at the moment of sending %s (node received it: %s): recovers without duplicates or gaps', async (purpose, reached) => {
    const plan = await rig.plan(usdt, [w], dest.address, { mode: 'fixed', fixedAmount: 10n * USDT });
    await crashWhenSending(plan.id, purpose, reached);

    // After reopening: no keys yet, nothing runs by itself, but the on-chain check is already done.
    expect(rig.job(plan.id).status).toBe('interrupted');
    const before = await chain.txCount(w.address);
    await rig.services.engine.reconcile();
    expect(await chain.txCount(w.address)).toBe(before);
    expect(() => rig.services.engine.resume(plan.id)).toThrow(/private key/);

    rig.importWallets([w]);
    rig.services.setMaster({ privateKey: rig.master.hex });
    rig.services.engine.resume(plan.id);
    await rig.services.engine.idle();

    const job = rig.job(plan.id);
    expect(job.status).toBe('completed');
    expect(await chain.tokenBalance(usdt, dest.address)).toBe(10n * USDT);
    expect(await chain.balance(w.address)).toBe(0n);
    expect(await chain.txCount(w.address)).toBe(2);
    expect(await chain.txCount(rig.master.address)).toBe(1);
    for (const p of ['fund', 'transfer', 'sweep']) {
      expect(job.items[0]?.txs.filter((t) => t.purpose === p && t.status === 'success'), p).toHaveLength(1);
    }
    expect(rig.services.store.unresolvedTxs()).toHaveLength(0);
  });

  it('stores no private key in the database; signed transactions are deleted once they have a result', async () => {
    const plan = await rig.plan(usdt, [w], dest.address);
    await rig.execute(plan.id);
    const rows = rig.services.db.prepare('SELECT raw FROM txs').all() as { raw: string | null }[];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.raw === null)).toBe(true);
  });
});

describe('locking the wallets during a batch', () => {
  it('pauses at a safe point, wipes the keys, and resumes without duplicates after reopening', async () => {
    const more = newWallets(3);
    rig.importWallets(more);
    for (const m of more) await chain.mint(usdt, m.address, USDT);
    await rig.services.vault.enableEncryption('test-Password-123');
    const plan = await rig.plan(usdt, [w, ...more], dest.address, { concurrency: 2 });
    rig.services.engine.start(plan.id);
    await until(() => rig.services.store.countTxs(31337).pending > 0, 'a pending transaction');
    await expect(rig.services.lock(false)).rejects.toThrow(/batch is running/);
    await rig.services.lock(true);
    expect(rig.services.vault.size).toBe(0);
    expect(rig.job(plan.id).status).toBe('interrupted');
    const frozen = await chain.txCount(rig.master.address);
    await new Promise((r) => setTimeout(r, 300));
    expect(await chain.txCount(rig.master.address)).toBe(frozen);

    expect(() => rig.services.engine.resume(plan.id)).toThrow(/Unlock/);
    await rig.services.unlock('test-Password-123');
    rig.services.engine.resume(plan.id);
    await rig.services.engine.idle();
    expect(rig.job(plan.id).status).toBe('completed');
    expect(await chain.tokenBalance(usdt, dest.address)).toBe(103n * USDT);
    expect(await chain.txCount(rig.master.address)).toBe(4);
  }, 90_000);
});

describe('the RPC dies during a batch', () => {
  it('locking still removes the private keys within seconds', async () => {
    const plan = await rig.plan(usdt, [w], dest.address);
    proxy.intercept = () => 'hang';
    rig.services.engine.start(plan.id);
    await new Promise((r) => setTimeout(r, 100));
    const started = Date.now();
    await rig.services.lock(true);
    expect(Date.now() - started).toBeLessThan(6000);
    expect(rig.services.vault.size).toBe(0);
    expect(rig.job(plan.id).status).toBe('interrupted');
    expect(rig.item(plan.id, w).status).toBe('queued');
  });
});

describe('gas price changes', () => {
  it('a small rise after funding uses the buffer, no extra funding', async () => {
    let price = GWEI;
    proxy.intercept = (c) => {
      if (isSend(c)) price = (GWEI * 110n) / 100n;
      return c.method === 'eth_gasPrice' ? { result: `0x${price.toString(16)}` } : 'pass';
    };
    const job = await rig.execute((await rig.plan(usdt, [w], dest.address)).id);
    expect(job.status).toBe('completed');
    expect(job.items[0]?.txs.filter((t) => t.purpose === 'fund')).toHaveLength(1);
  });

  it('a price that doubles after funding: funds the difference and finishes', async () => {
    let price = GWEI;
    proxy.intercept = (c) => {
      if (isSend(c)) price = 2n * GWEI;
      return c.method === 'eth_gasPrice' ? { result: `0x${price.toString(16)}` } : 'pass';
    };
    const job = await rig.execute((await rig.plan(usdt, [w], dest.address)).id);
    expect(job.status).toBe('completed');
    expect(job.items[0]?.txs.filter((t) => t.purpose === 'fund')).toHaveLength(2);
    expect(await chain.balance(w.address)).toBe(0n);
  });
});

describe('a source wallet is drained by a gas bot', () => {
  it('notices that the BNB is gone and never funds it again', async () => {
    proxy.intercept = (c) =>
      c.method === 'eth_getBalance' && String(c.params[0]).toLowerCase() === w.address.toLowerCase()
        ? { result: '0x0' }
        : 'pass';
    const job = await rig.execute((await rig.plan(usdt, [w], dest.address)).id);
    expect(job.items[0]?.status).toBe('failed');
    expect(job.items[0]?.reason).toContain('may be leaked');
    expect(await chain.txCount(rig.master.address)).toBe(1);
  });
});

describe('RPC layer', () => {
  const pool = (urls: string[], timeoutMs = 1000): RpcPool =>
    new RpcPool({
      chainId: 31337,
      urls: urls.map((url) => ({ url, custom: true })),
      timeoutMs,
      requestsPerSecond: 200,
    });

  it('timeouts and rate limits: switches to another endpoint', async () => {
    for (const fault of ['hang', { error: { code: -32005, message: 'rate limit exceeded' } }, { status: 503 }] as const) {
      proxy.intercept = () => fault;
      expect(Number(await pool([proxy.url, chain.url]).request('eth_chainId'))).toBe(31337);
    }
  });

  it('every endpoint fails: clear error that does not reveal URLs', async () => {
    proxy.intercept = () => 'hang';
    const p = pool([`${proxy.url}/v1/API_KEY_BI_MAT`], 1000);
    const err = await p.request('eth_blockNumber').catch((e: unknown) => e as Error);
    expect((err as Error).message).toContain('Could not connect to any RPC');
    expect((err as Error).message).not.toContain('API_KEY_BI_MAT');
  });

  it('refuses an endpoint with a wrong chain ID, also when broadcasting', async () => {
    proxy.intercept = (c) => (c.method === 'eth_chainId' ? { result: '0x1' } : 'pass');
    const p = pool([proxy.url]);
    await expect(p.request('eth_blockNumber')).rejects.toThrow(/Wrong network/);
    expect((await p.broadcast('0x00')).kind).toBe('rejected');
    expect(proxy.calls).not.toContain('eth_sendRawTransaction');
    const { endpoints } = await p.probe();
    expect(endpoints[0]).toMatchObject({ healthy: false });
    expect(endpoints[0]?.error).toContain('chain ID 1');
  });

  it('a revert is not mistaken for a network error', async () => {
    const before = proxy.calls.length;
    await expect(
      pool([proxy.url, chain.url]).request('eth_call', [
        { from: newWallet().address, to: usdt, data: transferData(dest.address, 1n) },
        'latest',
      ]),
    ).rejects.toThrow(/revert/i);
    expect(proxy.calls.slice(before).filter((m) => m === 'eth_call')).toHaveLength(1);
  });
});
