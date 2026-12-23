/** Main flow: fund gas -> transfer tokens -> sweep BNB, on a real EVM running locally. */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Address } from '../../shared/types.ts';
import { newWallet, newWallets, Rig, until } from '../helpers/rig.ts';
import { BNB, GAS_PRICE, TestChain } from '../helpers/testchain.ts';

const USDT = 10n ** 18n;
const RESERVE = 10n ** 15n;

let chain: TestChain;
let rig: Rig;
let usdt: Address;

beforeAll(async () => {
  chain = await TestChain.start();
  usdt = await chain.deploy('TestToken', ['Tether USD', 'USDT', 18]);
});
afterAll(() => chain.stop());
beforeEach(() => {
  rig = new Rig(chain);
});
afterEach(() => rig.dispose());

const sumFees = (job: { items: { txs: { fee: string | null }[] }[] }): bigint =>
  job.items.flatMap((i) => i.txs).reduce((s, t) => s + BigInt(t.fee ?? '0'), 0n);

describe('collects tokens from many wallets', () => {
  it('B, C, D lack BNB: funds gas, transfers all USDT and sweeps BNB down to exactly 0', async () => {
    const [b, c, d, e] = newWallets(4) as [ReturnType<typeof newWallet>, ReturnType<typeof newWallet>, ReturnType<typeof newWallet>, ReturnType<typeof newWallet>];
    const dest = newWallet();
    await rig.setupMaster();
    rig.importWallets([b, c, d, e]);
    await chain.mint(usdt, b.address, 1000n * USDT);
    await chain.mint(usdt, c.address, 500n * USDT + 7n);
    await chain.mint(usdt, d.address, 2000n * USDT);
    await chain.setBalance(c.address, 10n ** 13n / 10n);
    await chain.setBalance(d.address, BNB / 100n);

    const plan = await rig.plan(usdt, [b, c, d, e], dest.address);
    expect(plan.status).toBe('draft');
    expect(plan.totals).toMatchObject({ eligible: 3, ineligible: 1 });
    expect(rig.item(plan.id, e).reason).toContain('No USDT in this wallet');
    expect(BigInt(rig.item(plan.id, b).fundingBnb ?? '0')).toBeGreaterThan(0n);
    expect(rig.item(plan.id, d).fundingBnb).toBe('0');
    // The preview must not send any transaction.
    expect(await chain.txCount(rig.master.address)).toBe(0);

    const job = await rig.execute(plan.id);
    expect(job.status).toBe('completed');
    expect(await chain.tokenBalance(usdt, dest.address)).toBe(3500n * USDT + 7n);
    for (const w of [b, c, d]) {
      const item = rig.item(plan.id, w);
      expect(item).toMatchObject({ status: 'completed', transferState: 'success', sweepState: 'success', residualBnb: '0' });
      expect(await chain.balance(w.address)).toBe(0n);
      expect(await chain.tokenBalance(usdt, w.address)).toBe(0n);
    }
    expect(rig.item(plan.id, b).fundState).toBe('success');
    expect(rig.item(plan.id, d).fundState).toBe('skipped');

    // Conservation: the Master Gas Wallet gets everything back except exactly the gas fees.
    const initial = BNB + 10n ** 12n + BNB / 100n;
    expect(await chain.balance(rig.master.address)).toBe(initial - sumFees(job));
    expect(BigInt(job.actualGasFee)).toBe(sumFees(job));
  });

  it('20 wallets in parallel: Master Gas Wallet nonces are continuous, no duplicates, no extra transactions', async () => {
    const wallets = newWallets(20);
    const dest = newWallet();
    await rig.setupMaster();
    rig.importWallets(wallets);
    for (const w of wallets) await chain.mint(usdt, w.address, 10n * USDT);
    const plan = await rig.plan(usdt, wallets, dest.address, { concurrency: 10 });
    const job = await rig.execute(plan.id);
    expect(job.totals.completed).toBe(20);
    expect(await chain.tokenBalance(usdt, dest.address)).toBe(200n * USDT);

    const funds = job.items.flatMap((i) => i.txs).filter((t) => t.purpose === 'fund');
    expect(funds.map((t) => t.nonce).sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i));
    expect(await chain.txCount(rig.master.address)).toBe(20);
    for (const w of wallets) expect(await chain.txCount(w.address)).toBe(2);
  });

  it('transfers a fixed amount, and only from wallets above the minimum', async () => {
    const [a, b] = newWallets(2) as [ReturnType<typeof newWallet>, ReturnType<typeof newWallet>];
    const dest = newWallet();
    await rig.setupMaster();
    rig.importWallets([a, b]);
    await chain.mint(usdt, a.address, 100n * USDT);
    await chain.mint(usdt, b.address, 5n * USDT);

    const fixed = await rig.plan(usdt, [a, b], dest.address, { mode: 'fixed', fixedAmount: 30n * USDT });
    expect(rig.item(fixed.id, b).reason).toContain('Not enough USDT');
    await rig.execute(fixed.id);
    expect(await chain.tokenBalance(usdt, a.address)).toBe(70n * USDT);
    expect(await chain.tokenBalance(usdt, dest.address)).toBe(30n * USDT);

    const min = await rig.plan(usdt, [a, b], dest.address, { mode: 'threshold', minBalance: 5n * USDT });
    expect(rig.item(min.id, b).reason).toContain('not above the minimum');
    await rig.execute(min.id);
    expect(await chain.tokenBalance(usdt, a.address)).toBe(0n);
    expect(await chain.tokenBalance(usdt, b.address)).toBe(5n * USDT);
  });

  it('a 6-decimal token without a return value (old style) and a token with a 5% fee', async () => {
    const w = newWallet();
    const dest = newWallet();
    await rig.setupMaster();
    rig.importWallets([w]);
    const legacy = await chain.deploy('LegacyToken');
    const fee = await chain.deploy('FeeToken');
    await chain.mint(legacy, w.address, 1_234_567n);
    await chain.mint(fee, w.address, 1000n * 10n ** 9n);

    const p1 = await rig.plan(legacy, [w], dest.address);
    expect(p1.token).toMatchObject({ symbol: 'LEG', decimals: 6 });
    expect((await rig.execute(p1.id)).status).toBe('completed');
    expect(await chain.tokenBalance(legacy, dest.address)).toBe(1_234_567n);

    const p2 = await rig.plan(fee, [w], dest.address);
    await rig.execute(p2.id);
    const item = rig.item(p2.id, w);
    expect(item.status).toBe('completed');
    // Reports what was really received, not what was sent.
    expect(item.receivedAmount).toBe((950n * 10n ** 9n).toString());
  });

  it('the Master Gas Wallet is also a source wallet: it pays its own gas, no funding and no sweep', async () => {
    const dest = newWallet();
    await rig.setupMaster();
    await chain.mint(usdt, rig.master.address, 9n * USDT);
    const plan = await rig.plan(usdt, [rig.master], dest.address);
    const job = await rig.execute(plan.id);
    expect(job.items[0]).toMatchObject({ status: 'completed', fundState: 'skipped', sweepState: 'skipped' });
    expect(await chain.tokenBalance(usdt, dest.address)).toBe(9n * USDT);
    expect(await chain.balance(rig.master.address)).toBeGreaterThan((99n * BNB) / 100n);
  });
});

describe('the Master Gas Wallet is short of BNB', () => {
  it('runs only the eligible wallets and never touches the reserve', async () => {
    const wallets = newWallets(5);
    const dest = newWallet();
    await rig.setupMaster();
    rig.importWallets(wallets);
    for (const w of wallets) await chain.mint(usdt, w.address, USDT);
    // Leave a budget of exactly 2.5 wallets above the reserve.
    const probe = await rig.plan(usdt, wallets, dest.address);
    const perWallet = BigInt(probe.items[0]?.fundingBnb ?? '0') + 21_000n * GAS_PRICE;
    await chain.setBalance(rig.master.address, RESERVE + (perWallet * 5n) / 2n);
    const plan = await rig.plan(usdt, wallets, dest.address, { concurrency: 5 });
    expect(plan.totals.eligible).toBe(2);
    expect(plan.funding?.walletsShortOfMaster).toBe(3);
    expect(BigInt(plan.funding?.masterAfterFunding ?? '0')).toBeGreaterThanOrEqual(RESERVE);
    const job = await rig.execute(plan.id);
    expect(job.totals.completed).toBe(plan.totals.eligible);
    expect(await chain.tokenBalance(usdt, dest.address)).toBe(BigInt(plan.totals.eligible) * USDT);
  });

  it('the Master Gas Wallet is drained after the preview: stops at funding and does not touch the tokens', async () => {
    const w = newWallet();
    await rig.setupMaster();
    rig.importWallets([w]);
    await chain.mint(usdt, w.address, USDT);
    const plan = await rig.plan(usdt, [w], newWallet().address);
    await chain.setBalance(rig.master.address, RESERVE);
    const job = await rig.execute(plan.id);
    expect(job.status).toBe('partial');
    expect(job.items[0]).toMatchObject({ status: 'failed', fundState: 'failed', transferState: 'skipped', sweepState: 'skipped' });
    expect(job.items[0]?.fundError).toContain('The Master Gas Wallet does not have enough BNB');
    expect(await chain.tokenBalance(usdt, w.address)).toBe(USDT);
  });

  it('automatic funding off: wallets short of BNB are excluded in the preview', async () => {
    const [poor, rich] = newWallets(2) as [ReturnType<typeof newWallet>, ReturnType<typeof newWallet>];
    rig.importWallets([poor, rich]);
    await chain.mint(usdt, poor.address, USDT);
    await chain.mint(usdt, rich.address, USDT);
    await chain.setBalance(rich.address, BNB / 100n);
    const dest = newWallet();
    const plan = await rig.plan(usdt, [poor, rich], dest.address, { autoFund: false, autoSweep: false });
    expect(rig.item(plan.id, poor).reason).toContain('Not enough BNB');
    const job = await rig.execute(plan.id);
    expect(job.status).toBe('completed');
    expect(rig.item(plan.id, rich).sweepState).toBe('skipped');
    expect(await chain.balance(rich.address)).toBeGreaterThan(0n);
  });
});

describe('problematic tokens', () => {
  it('a honeypot is excluded in the preview with the reason given by the contract', async () => {
    const w = newWallet();
    await rig.setupMaster();
    rig.importWallets([w]);
    const bad = await chain.deploy('BlockedToken');
    await chain.mint(bad, w.address, USDT);
    const plan = await rig.plan(bad, [w], newWallet().address);
    expect(plan.items[0]).toMatchObject({ status: 'ineligible' });
    expect(plan.items[0]?.reason).toContain('Trading not enabled');
  });

  it('a token that returns false: detected before any BNB is spent on gas funding', async () => {
    const w = newWallet();
    await rig.setupMaster();
    rig.importWallets([w]);
    const bad = await chain.deploy('FalseToken');
    await chain.mint(bad, w.address, USDT);
    const plan = await rig.plan(bad, [w], newWallet().address);
    const job = await rig.execute(plan.id);
    expect(job.items[0]).toMatchObject({ status: 'failed', transferState: 'failed', fundState: 'skipped' });
    expect(await chain.txCount(rig.master.address)).toBe(0);
  });

  it('on-chain revert: marked Failed, Retry neither funds gas twice nor sends a duplicate', async () => {
    const w = newWallet();
    const dest = newWallet();
    await rig.setupMaster();
    rig.importWallets([w]);
    const late = await chain.deploy('LateRevertToken');
    await chain.mint(late, w.address, USDT);
    const plan = await rig.plan(late, [w], dest.address);
    const failed = await rig.execute(plan.id);
    expect(failed.status).toBe('partial');
    expect(failed.items[0]).toMatchObject({ status: 'failed', fundState: 'success', transferState: 'failed', sweepState: 'skipped' });
    expect(failed.items[0]?.transferError).toContain('revert');
    expect(await chain.balance(w.address)).toBeGreaterThan(0n);

    await chain.write(late, 'LateRevertToken', 'setBroken', [false]);
    rig.services.engine.retry(plan.id, null, false);
    await rig.services.engine.idle();
    const done = rig.job(plan.id);
    expect(done.status).toBe('completed');
    expect(await chain.tokenBalance(late, dest.address)).toBe(USDT);
    expect(await chain.balance(w.address)).toBe(0n);
    const transfers = done.items[0]?.txs.filter((t) => t.purpose === 'transfer').map((t) => t.status);
    expect(transfers).toEqual(['reverted', 'success']);
    // A finished batch has nothing left to retry.
    expect(() => rig.services.engine.retry(plan.id, null, true)).toThrow(/No wallets need a retry/);
  });

  it('sweeps BNB even after a failed transfer if the user turned the option on', async () => {
    rig.configure({ gas: { sweepOnFailure: true } });
    const w = newWallet();
    await rig.setupMaster();
    rig.importWallets([w]);
    const late = await chain.deploy('LateRevertToken');
    await chain.mint(late, w.address, USDT);
    const job = await rig.execute((await rig.plan(late, [w], newWallet().address)).id);
    expect(job.items[0]).toMatchObject({ status: 'failed', transferState: 'failed', sweepState: 'success' });
    expect(await chain.balance(w.address)).toBe(0n);
  });

  it('the transaction succeeds but the token does not move: the user has to check', async () => {
    const w = newWallet();
    await rig.setupMaster();
    rig.importWallets([w]);
    const silent = await chain.deploy('SilentToken');
    await chain.mint(silent, w.address, USDT);
    const plan = await rig.plan(silent, [w], newWallet().address);
    const job = await rig.execute(plan.id);
    expect(job.items[0]).toMatchObject({ status: 'review', transferState: 'unknown' });
    expect(() => rig.services.engine.retry(plan.id, null, false)).toThrow(/block explorer/);
  });
});

describe('prevents mistakes before signing', () => {
  it('refuses burn addresses, the token contract itself and wrong checksums', async () => {
    const w = newWallet();
    await rig.setupMaster();
    rig.importWallets([w]);
    await expect(rig.plan(usdt, [w], '0x0000000000000000000000000000000000000000')).rejects.toThrow(/token burn address/);
    await expect(rig.plan(usdt, [w], usdt)).rejects.toThrow(/token contract itself/);
    const valid = newWallet().address;
    const i = [...valid].findIndex((ch, n) => n > 1 && /[a-zA-Z]/.test(ch));
    const ch = valid[i] as string;
    const broken = (valid.slice(0, i) + (ch === ch.toLowerCase() ? ch.toUpperCase() : ch.toLowerCase()) + valid.slice(i + 1)) as Address;
    if (/[a-f]/.test(broken.slice(2)) && /[A-F]/.test(broken.slice(2))) {
      await expect(rig.plan(usdt, [w], broken)).rejects.toThrow(/checksum/);
    }
    await expect(rig.plan(usdt, [newWallet()], valid)).rejects.toThrow(/not in your wallet list/);
  });

  it('warns when a source wallet delegated through EIP-7702', async () => {
    const w = newWallet();
    await rig.setupMaster();
    rig.importWallets([w]);
    await chain.mint(usdt, w.address, USDT);
    await chain.rpc('anvil_setCode', [w.address, `0xef0100${usdt.slice(2).toLowerCase()}`]);
    const plan = await rig.plan(usdt, [w], newWallet().address);
    expect(plan.items[0]?.warning).toContain('EIP-7702');
  });

  it('does not create a plan when the gas price is above the limit', async () => {
    rig.configure({ gas: { minGasPriceGwei: '0.01', maxGasPriceGwei: '0.02' } });
    const w = newWallet();
    await rig.setupMaster();
    rig.importWallets([w]);
    await chain.mint(usdt, w.address, USDT);
    await expect(rig.plan(usdt, [w], newWallet().address)).rejects.toThrow(/above your limit/);
  });
});

describe('separate BNB sweep', () => {
  it('collects BNB into the Master Gas Wallet and reports wallets that hold only dust', async () => {
    const [a, b] = newWallets(2) as [ReturnType<typeof newWallet>, ReturnType<typeof newWallet>];
    await rig.setupMaster();
    rig.importWallets([a, b]);
    await chain.setBalance(a.address, BNB / 50n);
    await chain.setBalance(b.address, 21_000n * GAS_PRICE);
    const id = await rig.services.planner.planSweep(31337, [a.address, b.address], 2);
    expect(rig.item(id, b).reason).toContain('does not cover the sweep fee');
    const job = await rig.execute(id);
    expect(job.status).toBe('completed');
    expect(rig.item(id, a)).toMatchObject({ status: 'completed', sweepState: 'success', residualBnb: '0' });
    expect(await chain.balance(a.address)).toBe(0n);
    expect(await chain.balance(rig.master.address)).toBe(BNB + BNB / 50n - sumFees(job));
  });
});

describe('batch control', () => {
  it('Cancel: broadcasts nothing more, and transactions already broadcast are tracked to the end', async () => {
    const wallets = newWallets(4);
    const dest = newWallet();
    await rig.setupMaster();
    rig.importWallets(wallets);
    for (const w of wallets) await chain.mint(usdt, w.address, USDT);
    const plan = await rig.plan(usdt, wallets, dest.address, { concurrency: 1 });
    await chain.automine(false);
    try {
      rig.services.engine.start(plan.id);
      await until(() => rig.services.store.unresolvedTxs().some((t) => t.status === 'pending'), 'the funding tx to be broadcast');
      await rig.services.engine.cancel(plan.id);
    } finally {
      await chain.automine(true);
      await chain.mine();
    }
    await rig.services.engine.idle();
    const job = rig.job(plan.id);
    expect(job.status).toBe('cancelled');
    expect(job.totals.cancelled).toBe(4);
    expect(job.items[0]).toMatchObject({ fundState: 'success', transferState: 'pending' });
    expect(job.items[0]?.reason).toContain('received BNB');
    expect(job.items.flatMap((i) => i.txs)).toHaveLength(1);
    expect(await chain.tokenBalance(usdt, dest.address)).toBe(0n);

    // Running the cancelled batch again uses the BNB already funded and does not fund the first wallet twice.
    rig.services.engine.retry(plan.id, null, false);
    await rig.services.engine.idle();
    expect(rig.job(plan.id).status).toBe('completed');
    expect(rig.job(plan.id).items[0]?.txs.filter((t) => t.purpose === 'fund')).toHaveLength(1);
    expect(await chain.tokenBalance(usdt, dest.address)).toBe(4n * USDT);
  });

  it('Cancel after the token left: says the token was transferred, running again only sweeps BNB', async () => {
    const w = newWallet();
    const dest = newWallet();
    await rig.setupMaster();
    rig.importWallets([w]);
    await chain.mint(usdt, w.address, USDT);
    await chain.setBalance(w.address, BNB / 100n);
    const plan = await rig.plan(usdt, [w], dest.address);
    await chain.automine(false);
    try {
      rig.services.engine.start(plan.id);
      await until(() => rig.services.store.unresolvedTxs().some((t) => t.purpose === 'transfer' && t.status === 'pending'), 'the token transfer to be broadcast');
      await rig.services.engine.cancel(plan.id);
    } finally {
      await chain.automine(true);
      await chain.mine();
    }
    await rig.services.engine.idle();
    const item = rig.item(plan.id, w);
    expect(item).toMatchObject({ status: 'cancelled', transferState: 'success' });
    expect(item.reason).toContain('The token was transferred');

    // The wallet receives more tokens later: running again must not transfer a second time.
    await chain.mint(usdt, w.address, USDT);
    rig.services.engine.retry(plan.id, null, false);
    await rig.services.engine.idle();
    const after = rig.item(plan.id, w);
    expect(after).toMatchObject({ status: 'completed', sweepState: 'success' });
    expect(after.txs.map((t) => t.purpose).sort()).toEqual(['sweep', 'transfer']);
    expect(await chain.tokenBalance(usdt, dest.address)).toBe(USDT);
    expect(await chain.balance(w.address)).toBe(0n);
  });

  it('never runs two batches at once and never runs a finished batch again', async () => {
    const w = newWallet();
    await rig.setupMaster();
    rig.importWallets([w]);
    await chain.mint(usdt, w.address, USDT);
    const p1 = await rig.plan(usdt, [w], newWallet().address);
    const p2 = await rig.plan(usdt, [w], newWallet().address);
    rig.services.engine.start(p1.id);
    expect(() => rig.services.engine.start(p2.id)).toThrow(/Another batch is running/);
    expect(() => rig.services.setMaster({ address: w.address })).toThrow(/batch is running/i);
    expect(() => rig.services.removeWallets([w.address])).toThrow(/batch is running/i);
    await rig.services.engine.idle();
    expect(() => rig.services.engine.start(p1.id)).toThrow(/already been run/);
    // Batch 2 relies on an old balance: it notices that the wallet has no tokens left and skips it.
    const second = await rig.execute(p2.id);
    expect(second.items[0]).toMatchObject({ status: 'skipped', transferState: 'skipped' });
  });
});
