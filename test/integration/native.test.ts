/** Collects BNB itself from many wallets. Each sender pays its own fee, the Master Gas Wallet is not involved. */

import { rmSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { newWallet, newWallets, Rig, until } from '../helpers/rig.ts';
import type { TestWallet } from '../helpers/rig.ts';
import { BNB, FaultyRpc, GAS_PRICE, TestChain } from '../helpers/testchain.ts';

const FEE = 21_000n * GAS_PRICE;
let chain: TestChain;
let proxy: FaultyRpc;
let rig: Rig;
const crashDirs: string[] = [];

beforeAll(async () => {
  chain = await TestChain.start();
});
afterAll(async () => {
  await chain.stop();
  for (const d of crashDirs) rmSync(d, { recursive: true, force: true });
});
beforeEach(async () => {
  proxy = await FaultyRpc.start(chain.url);
  rig = new Rig(chain, proxy.url);
});
afterEach(async () => {
  proxy.intercept = () => 'pass';
  await rig.dispose();
  await proxy.stop();
});

async function fund(wallets: TestWallet[], amounts: bigint[]): Promise<void> {
  rig.importWallets(wallets);
  for (const [i, w] of wallets.entries()) await chain.setBalance(w.address, amounts[i] ?? 0n);
}

describe('gom BNB', () => {
  it('10 wallets into 1 without a Master Gas Wallet: sources end at exactly 0, not one wei is lost except fees', async () => {
    const wallets = newWallets(10);
    const dest = newWallet();
    const amounts = wallets.map((_, i) => BNB / 100n + BigInt(i) * 1_234_567n);
    await fund(wallets, amounts);

    const plan = await rig.planNative(wallets, dest.address);
    expect(plan).toMatchObject({ kind: 'transfer', token: null, autoFund: false, autoSweep: false, totals: { eligible: 10, ineligible: 0 } });
    // The preview must not send anything.
    expect(await chain.balance(dest.address)).toBe(0n);

    const job = await rig.execute(plan.id);
    expect(job.status).toBe('completed');
    let received = 0n;
    let fees = 0n;
    for (const [i, w] of wallets.entries()) {
      const item = rig.item(plan.id, w);
      expect(item).toMatchObject({ status: 'completed', transferState: 'success', fundState: 'skipped', sweepState: 'skipped' });
      expect(await chain.balance(w.address)).toBe(0n);
      expect(await chain.txCount(w.address)).toBe(1);
      expect(item.txs).toHaveLength(1);
      expect(item.receivedAmount).toBe(item.amount);
      expect(BigInt(item.receivedAmount ?? '0') + BigInt(item.txs[0]?.fee ?? '0')).toBe(amounts[i]);
      received += BigInt(item.receivedAmount ?? '0');
      fees += BigInt(item.txs[0]?.fee ?? '0');
    }
    expect(await chain.balance(dest.address)).toBe(received);
    expect(received + fees).toBe(amounts.reduce((a, b) => a + b, 0n));
  });

  it('fixed amount: wallets that cannot pay the amount plus the fee are skipped, the others keep the rest', async () => {
    const [rich, exact, poor] = newWallets(3) as [TestWallet, TestWallet, TestWallet];
    const dest = newWallet();
    const amount = BNB / 1000n;
    await fund([rich, exact, poor], [BNB / 100n, amount + 10n * FEE, amount + 5n]);
    const plan = await rig.planNative([rich, exact, poor], dest.address, { mode: 'fixed', fixedAmount: amount });
    expect(rig.item(plan.id, poor)).toMatchObject({ status: 'ineligible' });
    expect(rig.item(plan.id, poor).reason).toContain('plus the gas fee');
    expect((await rig.execute(plan.id)).status).toBe('completed');
    expect(await chain.balance(dest.address)).toBe(2n * amount);
    const fee = BigInt(rig.item(plan.id, rich).txs[0]?.fee ?? '0');
    expect(await chain.balance(rich.address)).toBe(BNB / 100n - amount - fee);
    expect(await chain.balance(poor.address)).toBe(amount + 5n);
  });

  it('only wallets above the minimum', async () => {
    const [a, b] = newWallets(2) as [TestWallet, TestWallet];
    const dest = newWallet();
    await fund([a, b], [BNB / 10n + 1n, BNB / 10n]);
    const plan = await rig.planNative([a, b], dest.address, { mode: 'threshold', minBalance: BNB / 10n });
    expect(rig.item(plan.id, b).reason).toContain('not above the minimum');
    await rig.execute(plan.id);
    expect(await chain.balance(a.address)).toBe(0n);
    expect(await chain.balance(b.address)).toBe(BNB / 10n);
  });

  it('explains empty wallets, wallets that cannot pay the fee and the destination itself; warns about the Master Gas Wallet', async () => {
    const [empty, dust, same] = newWallets(3) as [TestWallet, TestWallet, TestWallet];
    await rig.setupMaster();
    await fund([empty, dust, same], [0n, 1000n, BNB]);
    const plan = await rig.planNative([empty, dust, same, rig.master], same.address);
    expect(rig.item(plan.id, empty).reason).toBe('No BNB in this wallet');
    expect(rig.item(plan.id, dust).reason).toContain('does not cover the gas fee');
    expect(rig.item(plan.id, same).reason).toContain('same as the destination');
    expect(rig.item(plan.id, rig.master)).toMatchObject({ status: 'ready' });
    expect(rig.item(plan.id, rig.master).warning).toContain('Master Gas Wallet');
  });

  it('refuses burn addresses and invalid amounts', async () => {
    const w = newWallet();
    await fund([w], [BNB]);
    await expect(rig.planNative([w], '0x0000000000000000000000000000000000000000')).rejects.toThrow(/token burn address/);
    await expect(rig.planNative([w], '0x000000000000000000000000000000000000dEaD')).rejects.toThrow(/token burn address/);
    await expect(rig.planNative([w], newWallet().address, { mode: 'fixed', fixedAmount: 0n })).rejects.toThrow(/greater than 0/);
    await expect(rig.planNative([w], newWallet().address, { mode: 'threshold' })).rejects.toThrow(/minimum/);
  });

  it('a contract that does not accept BNB is excluded in the preview and costs no gas', async () => {
    const w = newWallet();
    await fund([w], [BNB]);
    const contract = await chain.deploy('TestToken', ['T', 'T', 18]);
    const plan = await rig.planNative([w], contract);
    expect(plan.warnings.join(' ')).toContain('smart contract');
    expect(rig.item(plan.id, w).status).toBe('ineligible');
    expect(await chain.txCount(w.address)).toBe(0);
  });

  it('the balance grew after the preview: transfers the real balance at sending time', async () => {
    const w = newWallet();
    const dest = newWallet();
    await fund([w], [BNB]);
    const plan = await rig.planNative([w], dest.address);
    await chain.setBalance(w.address, 3n * BNB);
    await rig.execute(plan.id);
    expect(await chain.balance(w.address)).toBe(0n);
    expect(await chain.balance(dest.address)).toBe(3n * BNB - BigInt(rig.item(plan.id, w).txs[0]?.fee ?? '0'));
  });
});

describe('collecting BNB when something goes wrong', () => {
  const isSend = (c: { method: string }): boolean => c.method === 'eth_sendRawTransaction';
  const half = BNB / 2n;

  it('the node receives the transaction but does not answer: no second transaction', async () => {
    const w = newWallet();
    const dest = newWallet();
    await fund([w], [BNB]);
    proxy.intercept = (c) => (isSend(c) ? 'swallow' : 'pass');
    const plan = await rig.planNative([w], dest.address, { mode: 'fixed', fixedAmount: half / 2n });
    expect((await rig.execute(plan.id)).status).toBe('completed');
    expect(await chain.balance(dest.address)).toBe(half / 2n);
    expect(await chain.txCount(w.address)).toBe(1);
  });

  it('Retry after success transfers nothing more', async () => {
    const w = newWallet();
    const dest = newWallet();
    await fund([w], [BNB]);
    const plan = await rig.planNative([w], dest.address, { mode: 'fixed', fixedAmount: half / 2n });
    await rig.execute(plan.id);
    expect(() => rig.services.engine.retry(plan.id, null, false)).toThrow();
    expect(await chain.balance(dest.address)).toBe(half / 2n);
  });

  it.each([false, true])('power cut at the moment of sending (node received it: %s): resumes without a duplicate and without a Master Gas Wallet', async (reached) => {
    const w = newWallet();
    const dest = newWallet();
    await fund([w], [BNB]);
    const plan = await rig.planNative([w], dest.address, { mode: 'fixed', fixedAmount: half / 2n });
    let dir: string | null = null;
    proxy.intercept = (c) => {
      if (dir) return 'hang';
      if (!isSend(c)) return 'pass';
      dir = rig.snapshotDisk();
      return reached ? 'swallow' : 'hang';
    };
    rig.services.engine.start(plan.id);
    await until(() => dir !== null, 'the transaction to be sent');
    await new Promise((r) => setTimeout(r, 200));
    const old = rig.services;
    crashDirs.push(dir as unknown as string);
    await rig.rebootFrom(dir as unknown as string, chain.url);
    await old.close();

    expect(rig.job(plan.id).status).toBe('interrupted');
    // After reopening, the app only checks. It sends nothing until the user clicks Resume.
    const sent = await chain.txCount(w.address);
    await rig.services.engine.reconcile();
    expect(await chain.txCount(w.address)).toBe(sent);
    rig.importWallets([w]);
    rig.services.engine.resume(plan.id);
    await rig.services.engine.idle();
    expect(rig.job(plan.id).status).toBe('completed');
    expect(await chain.balance(dest.address)).toBe(half / 2n);
    expect(await chain.txCount(w.address)).toBe(1);
  });
});
