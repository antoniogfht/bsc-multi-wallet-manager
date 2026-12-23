/** Several EVM networks: choosing one, adding one, settings per network and the different ways of charging fees. */

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { FEE_ORACLES } from '../../server/core/fees.ts';
import { MAIN_CHAINS } from '../../server/core/networks.ts';
import { DEFAULT_SETTINGS } from '../../server/core/settings.ts';
import { Services } from '../../server/services.ts';
import type { ServiceOptions } from '../../server/services.ts';
import type { Address, Job } from '../../shared/types.ts';
import { newWallet, newWallets, Rig, testConfig } from '../helpers/rig.ts';
import type { TestWallet } from '../helpers/rig.ts';
import { BNB, FaultyRpc, GAS_PRICE, TestChain } from '../helpers/testchain.ts';

const codeOf = async (fn: () => unknown): Promise<string> => {
  try {
    await fn();
    return 'no error';
  } catch (err) {
    return (err as { code?: string }).code ?? String(err);
  }
};
const word = (n: bigint): string => `0x${n.toString(16).padStart(64, '0')}`;
const offline = async (): Promise<Response> => new Response('{}', { status: 503 });

const open: { stop: () => unknown }[] = [];
afterEach(async () => {
  for (const s of open.splice(0).reverse()) await s.stop();
});

/** The real network definition of `chainId`, connected only to a chain on this computer. */
function servicesFor(chainId: number, rpc: string, options: ServiceOptions = {}): Services {
  const s = new Services(testConfig('', { localRpcUrl: null, envRpcUrls: { [chainId]: [rpc] } }), {
    dbPath: ':memory:', pollMs: 40, openQuota: [], limitPauseMs: 0, fetchFn: offline, ...options,
  });
  open.push({ stop: () => s.close() });
  s.selectNetwork(chainId);
  s.updateSettings({
    ...s.settings.get(),
    gas: { ...s.settings.get().gas, priceMultiplierPct: 100, maxGasPriceGwei: '50' },
    batch: { concurrency: 3, confirmations: 1, receiptTimeoutSec: 15 },
    rpc: { requestsPerSecond: 200, timeoutMs: 3000, useDefaultRpcs: false },
  });
  return s;
}

async function run(s: Services, token: Address, sources: TestWallet[], destination: Address): Promise<Job> {
  const id = await s.planner.planTransfer(s.chainId, {
    token, sources: sources.map((w) => w.address), destination, mode: 'max', fixedAmount: null, minBalance: null, autoFund: true, autoSweep: true, concurrency: 3,
  });
  s.engine.start(id);
  await s.engine.idle();
  return s.store.fullJob(id, new Map()) as Job;
}

describe('choosing a network', () => {
  let chain: TestChain;
  let rig: Rig;
  beforeAll(async () => {
    chain = await TestChain.start();
    rig = new Rig(chain);
  });
  afterAll(async () => {
    await rig.dispose();
    await chain.stop();
  });

  it('keeps gas and batch settings separate for every network', () => {
    const { settings } = rig.services;
    const bsc = settings.get(56);
    const polygon = settings.get(137);
    expect(bsc.gas).toEqual(DEFAULT_SETTINGS.gas);
    expect(polygon.gas.maxGasPriceGwei).toBe('2000');
    expect(polygon.gas.limitBufferPct).toBe(bsc.gas.limitBufferPct);
    const before = settings.get(31337);
    settings.set({ ...before, gas: { ...before.gas, maxGasPriceGwei: '7' } });
    expect(settings.get().gas.maxGasPriceGwei).toBe('7');
    expect(settings.get(56)).toEqual(bsc);
    expect(settings.gasPolicy(137).maxWei).toBe(2000n * 10n ** 9n);
    settings.set(before);
  });

  it('every network has limits that make sense together', () => {
    for (const id of [...MAIN_CHAINS, 97, 11155111]) {
      const s = rig.services.settings.get(id);
      // The same check as for settings typed by the user.
      expect(() => rig.services.settings.set({ ...s, activeChainId: id }), String(id)).not.toThrow();
    }
    rig.services.settings.select(31337);
  });

  it('nothing of a batch runs while another network is selected', async () => {
    const token = await chain.deploy('TestToken', ['Test USD', 'TUSD', 18]);
    const [w, dest] = newWallets(2) as [TestWallet, TestWallet];
    await rig.setupMaster();
    await chain.mint(token, w.address, 5n * BNB);
    rig.importWallets([w]);
    const plan = await rig.plan(token, [w], dest.address);
    const { engine, settings, store } = rig.services;
    settings.select(56);
    expect(await codeOf(() => engine.start(plan.id))).toBe('WRONG_NETWORK');
    store.setJobStatus(plan.id, 'interrupted');
    store.patchItem(plan.items[0]?.id ?? 0, { status: 'queued' });
    expect(await codeOf(() => engine.resume(plan.id))).toBe('WRONG_NETWORK');
    expect(await codeOf(() => engine.retry(plan.id, null, true))).toBe('WRONG_NETWORK');
    expect(await chain.txCount(w.address)).toBe(0);
    expect(await chain.txCount(rig.master.address)).toBe(0);
    settings.select(31337);
    engine.resume(plan.id);
    await engine.idle();
    expect(rig.job(plan.id).status).toBe('completed');
    expect(await chain.tokenBalance(token, dest.address)).toBe(5n * BNB);
  });

  it('reads wallets on a network where they were never read', async () => {
    const s = servicesFor(1, chain.url);
    s.portfolio.addWallets([{ address: newWallet().address, label: '' }]);
    expect(s.portfolio.neverScanned(1)).toHaveLength(1);
    expect(s.portfolio.neverScanned(137)).toHaveLength(1);
  });
});

describe('networks added by the user', () => {
  let chain: TestChain;
  beforeAll(async () => {
    chain = await TestChain.start({ chainId: 424242 });
  });
  afterAll(() => chain.stop());
  const details = { name: 'My Chain', nativeSymbol: 'MINE', explorer: 'https://scan.example/', isTest: false };

  it('reads the chain ID and the fees from the RPC, runs a batch and survives a restart', async () => {
    const local = await TestChain.start();
    const rig = new Rig(local);
    open.push({ stop: () => local.stop() }, { stop: () => rig.dispose() });
    const s = rig.services;
    expect(await s.detectNetwork(chain.url)).toMatchObject({ chainId: 424242, known: null, offeredAs: null, fees: 'exact' });
    const added = await s.addNetwork(chain.url, details);
    expect(added).toMatchObject({ chainId: 424242, name: 'My Chain', nativeSymbol: 'MINE', explorer: 'https://scan.example', custom: true, isTest: false });
    expect(s.state()).toMatchObject({ network: { chainId: 424242 }, settings: { activeChainId: 424242 } });
    // 20 times the price at the moment the network was added.
    expect(s.settings.get().gas.maxGasPriceGwei).toBe('20');

    const token = await chain.deploy('TestToken', ['Test USD', 'TUSD', 18]);
    const [a, b, dest] = newWallets(3) as [TestWallet, TestWallet, TestWallet];
    rig.importWallets([a, b]);
    await chain.setBalance(rig.master.address, BNB);
    s.setMaster({ privateKey: rig.master.hex });
    for (const w of [a, b]) await chain.mint(token, w.address, 2n * BNB);
    s.updateSettings({ ...s.settings.get(), batch: { concurrency: 2, confirmations: 1, receiptTimeoutSec: 15 } });
    const job = await run(s, token, [a, b], dest.address);
    expect(job.status).toBe('completed');
    expect(job.items.map((i) => i.sweepNote)).toEqual(['Remaining MINE balance: 0', 'Remaining MINE balance: 0']);
    expect(job.items[0]?.txs[0]?.explorerUrl ?? '').toMatch(/^https:\/\/scan\.example\/tx\/0x/);
    expect(await chain.tokenBalance(token, dest.address)).toBe(4n * BNB);
    expect(await chain.balance(a.address)).toBe(0n);

    await rig.restart();
    expect(rig.services.state()).toMatchObject({ network: { chainId: 424242, name: 'My Chain', custom: true } });
    rig.services.selectNetwork(56);
    rig.services.removeNetwork(424242);
    expect(rig.services.networks.has(424242)).toBe(false);
    await rig.restart();
    expect(rig.services.networks.has(424242)).toBe(false);
  });

  it('refuses a network that is in the list, wrong details and addresses that are no RPC', async () => {
    const bsc = await TestChain.start({ chainId: 56 });
    open.push({ stop: () => bsc.stop() });
    const s = servicesFor(1, chain.url);
    expect(await s.detectNetwork(bsc.url)).toMatchObject({ offeredAs: 'BNB Smart Chain', known: { name: 'BNB Smart Chain' } });
    expect(await codeOf(() => s.addNetwork(bsc.url, details))).toBe('NETWORK_EXISTS');
    expect(await codeOf(() => s.addNetwork(chain.url, { ...details, name: '  ' }))).toBe('BAD_NETWORK');
    expect(await codeOf(() => s.addNetwork(chain.url, { ...details, nativeSymbol: '=HYPERLINK' }))).toBe('BAD_NETWORK');
    expect(await codeOf(() => s.addNetwork(chain.url, { ...details, explorer: 'javascript:alert(1)' }))).toBe('BAD_NETWORK');
    expect(await codeOf(() => s.addNetwork(chain.url, { ...details, explorer: 'http://scan.example' }))).toBe('BAD_NETWORK');
    expect(await codeOf(() => s.detectNetwork('http://rpc.example.org'))).toBe('BAD_RPC_URL');
    expect(await codeOf(() => s.detectNetwork('http://127.0.0.1:1'))).toBe('RPC_UNAVAILABLE');
    expect(s.chainId).toBe(1);
  });

  it('a public network with real assets cannot be passed off as a test network', async () => {
    const mantleLike = await TestChain.start({ chainId: 80094 });
    open.push({ stop: () => mantleLike.stop() });
    const s = servicesFor(1, chain.url);
    const added = await s.addNetwork(mantleLike.url, { ...details, isTest: true });
    expect(added).toMatchObject({ chainId: 80094, isTest: false });
    // The most widely known test key of all.
    const r = s.importWallets('0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80', false);
    expect(r.added).toEqual([]);
    expect(r.errors).toHaveLength(1);
  });

  it('an RPC URL that may contain a key is not written to the database in plain text', async () => {
    const path = 'A1b2C3d4E5f6G7h8I9j0K1l2';
    const front = await FaultyRpc.start(chain.url);
    open.push({ stop: () => front.stop() });
    const s = servicesFor(1, chain.url);
    await s.addNetwork(`${front.url}/v2/${path}`, details);
    expect(JSON.stringify(s.db.prepare('SELECT * FROM settings').all())).not.toContain(path);
    expect(s.customRpcs(424242)).toEqual({ urls: [`${front.url}/v2/${path}`], source: 'memory' });
    expect(s.state().networkStatus.endpoints.map((e) => e.label).join()).not.toContain(path);
  });

  it('cannot be removed while a transaction on it has no result', async () => {
    const s = servicesFor(1, chain.url);
    await s.addNetwork(chain.url, details);
    const id = s.store.createJob(
      { chainId: 424242, kind: 'transfer', token: null, destination: newWallet().address, mode: 'max', fixedAmount: null, minBalance: null, autoFund: false, autoSweep: false, concurrency: 1, funding: null, warnings: [] },
      [{ wallet: newWallet().address, status: 'queued' }],
    );
    s.store.setJobStatus(id, 'interrupted');
    expect(await codeOf(() => s.removeNetwork(424242))).toBe('NETWORK_IN_USE');
    expect(await codeOf(() => s.removeNetwork(1))).toBe('BAD_NETWORK');
    s.store.setJobStatus(id, 'cancelled');
    s.removeNetwork(424242);
    expect(s.networks.has(424242)).toBe(false);
  });

  it('are off when the page may contact only its own list of servers', async () => {
    const local = await TestChain.start();
    const rig = new Rig(local);
    open.push({ stop: () => local.stop() }, { stop: () => rig.dispose() });
    await rig.services.addNetwork(chain.url, details);
    await rig.restart({ ownNetworks: false });
    const s = rig.services;
    expect(s.state().ownNetworks).toBe(false);
    expect(s.networks.has(424242)).toBe(false);
    // The saved choice is not available, so the first network is used.
    expect(s.chainId).toBe(56);
    expect(await codeOf(() => s.detectNetwork(chain.url))).toBe('OWN_NETWORKS_OFF');
    expect(await codeOf(() => s.addNetwork(chain.url, details))).toBe('OWN_NETWORKS_OFF');
    expect(await codeOf(() => s.setCustomRpcs(56, ['https://rpc.example.org']))).toBe('OWN_NETWORKS_OFF');
    await rig.restart();
    expect(rig.services.chainId).toBe(424242);
  });
});

describe('fees on top of gas', () => {
  const L1_FEE = 5_000_000_000_000n;
  let chain: TestChain;
  let proxy: FaultyRpc;
  let token: Address;
  beforeAll(async () => {
    chain = await TestChain.start({ chainId: 8453 });
    proxy = await FaultyRpc.start(chain.url);
    token = await chain.deploy('TestToken', ['USD Coin', 'USDC', 6]);
  });
  afterAll(async () => {
    await proxy.stop();
    await chain.stop();
  });

  /** Answers like the fee contract of an OP Stack network: a layer 1 fee, and an operator fee of 3 per gas. */
  const withOracle = (l1: bigint | null) => {
    proxy.intercept = ({ method, params }) => {
      const call = params[0] as { to?: string; data?: string } | undefined;
      if (method !== 'eth_call' || call?.to?.toLowerCase() !== FEE_ORACLES.op.toLowerCase()) return 'pass';
      if (call.data?.startsWith('0x49948e0e')) return l1 === null ? { status: 503 } : { result: word(l1) };
      return { result: word(BigInt(`0x${call.data?.slice(10) ?? '0'}`) * 3n) };
    };
  };

  it('are funded, kept back in the sweep and never leave a wallet stuck', async () => {
    withOracle(L1_FEE);
    const s = servicesFor(8453, proxy.url);
    const [a, b, dest] = newWallets(3) as [TestWallet, TestWallet, TestWallet];
    const master = newWallet();
    await chain.setBalance(master.address, BNB);
    for (const w of [a, b]) await chain.mint(token, w.address, 1_000_000n);
    s.importWallets(`${a.hex}\n${b.hex}`, false);
    s.setMaster({ privateKey: master.hex });
    const job = await run(s, token, [a, b], dest.address);
    expect(job.status).toBe('completed');
    expect(await chain.tokenBalance(token, dest.address)).toBe(2_000_000n);
    // Two layer 1 fees with their margin are part of the funding.
    const extra = (L1_FEE * 130n) / 100n;
    expect(BigInt(job.funding?.totalFunding ?? '0')).toBeGreaterThan(4n * extra);
    for (const w of [a, b]) {
      // This chain does not really charge the extra fee, so exactly the predicted part of the sweep stays.
      expect(await chain.balance(w.address)).toBe(extra + 21_000n * 3n);
    }
  });

  it('are kept back when the coin itself is transferred', async () => {
    withOracle(L1_FEE);
    const s = servicesFor(8453, proxy.url);
    const [w, dest] = newWallets(2) as [TestWallet, TestWallet];
    await chain.setBalance(w.address, BNB);
    s.importWallets(w.hex, false);
    const id = await s.planner.planNativeTransfer(8453, { sources: [w.address], destination: dest.address, mode: 'max', fixedAmount: null, minBalance: null, concurrency: 1 });
    s.engine.start(id);
    await s.engine.idle();
    const left = (L1_FEE * 130n) / 100n + 21_000n * 3n;
    expect(await chain.balance(w.address)).toBe(left);
    expect(await chain.balance(dest.address)).toBe(BNB - left - 21_000n * GAS_PRICE);
  });

  it('stop the preview when they cannot be read, instead of counting as zero', async () => {
    withOracle(null);
    const s = servicesFor(8453, proxy.url);
    const w = newWallet();
    await chain.setBalance(w.address, BNB);
    s.importWallets(w.hex, false);
    const plan = () =>
      s.planner.planNativeTransfer(8453, { sources: [w.address], destination: newWallet().address, mode: 'max', fixedAmount: null, minBalance: null, concurrency: 1 });
    await expect(plan()).rejects.toThrow();
  });

  it('are recognised from the contracts of an unknown network', async () => {
    const unknown = await TestChain.start({ chainId: 515151 });
    const front = await FaultyRpc.start(unknown.url);
    open.push({ stop: () => unknown.stop() }, { stop: () => front.stop() });
    const s = servicesFor(1, chain.url);
    const answer = (oracle: string | null, gas = '0x5208', arbitrum = false) => {
      front.intercept = ({ method, params }) => {
        const call = params[0] as { to?: string } | undefined;
        if (method === 'eth_getCode' && arbitrum) return { result: '0xfe' };
        if (method === 'eth_estimateGas') return { result: gas };
        if (method === 'eth_call' && call?.to?.toLowerCase() === oracle?.toLowerCase()) return { result: word(7n) };
        return 'pass';
      };
    };
    const fees = async (): Promise<string> => (await s.detectNetwork(front.url)).fees;
    answer(null);
    expect(await fees()).toBe('exact');
    answer(FEE_ORACLES.op);
    expect(await fees()).toBe('op');
    answer(FEE_ORACLES.scroll);
    expect(await fees()).toBe('scroll');
    answer(null, '0x6270');
    expect(await fees()).toBe('estimate');
    answer(null, '0x5208', true);
    expect(await fees()).toBe('estimate');
  });

  it('that cannot be predicted make a network unsupported', async () => {
    const mantle = await TestChain.start({ chainId: 5000 });
    open.push({ stop: () => mantle.stop() });
    const s = servicesFor(1, chain.url);
    expect(await codeOf(() => s.detectNetwork(mantle.url))).toBe('UNSUPPORTED_FEES');
    // Like ZKsync, which has its own rules for gas.
    const unknown = await TestChain.start({ chainId: 515151 });
    const front = await FaultyRpc.start(unknown.url);
    open.push({ stop: () => unknown.stop() }, { stop: () => front.stop() });
    front.intercept = ({ method }) => (method === 'eth_estimateGas' ? { error: { code: 3, message: 'invalid sender' } } : 'pass');
    expect(await codeOf(() => s.detectNetwork(front.url))).toBe('UNSUPPORTED_FEES');
  });

  it('follow the network when a transfer to a wallet that was never used costs more than 21,000 gas', async () => {
    // The rules Ethereum Sepolia got in October 2026: 21,000 gas for a wallet in use, about 204,600 for a new one.
    const local = await TestChain.start({ chainId: 1 });
    const front = await FaultyRpc.start(local.url);
    open.push({ stop: () => local.stop() }, { stop: () => front.stop() });
    const used = new Set<string>();
    front.intercept = ({ method, params }) => {
      const call = params[0] as { to?: string; data?: string } | undefined;
      if (method !== 'eth_estimateGas' || call?.data) return 'pass';
      return { result: `0x${(used.has(call?.to?.toLowerCase() ?? '') ? 21_000 : 204_600).toString(16)}` };
    };
    const s = servicesFor(1, front.url);
    const usd = await local.deploy('TestToken', ['USD Coin', 'USDC', 6]);
    const [fresh, old, dest] = newWallets(3) as [TestWallet, TestWallet, TestWallet];
    const master = newWallet();
    await local.setBalance(master.address, BNB);
    for (const w of [fresh, old]) await local.mint(usd, w.address, 9n);
    used.add(master.address.toLowerCase()).add(old.address.toLowerCase());
    s.importWallets(`${fresh.hex}\n${old.hex}`, false);
    s.setMaster({ privateKey: master.hex });
    const id = await s.planner.planTransfer(1, {
      token: usd, sources: [fresh.address, old.address], destination: dest.address, mode: 'max', fixedAmount: null, minBalance: null, autoFund: true, autoSweep: true, concurrency: 1,
    });
    // The preview counts one expensive and one normal funding.
    const plan = s.store.fullJob(id, new Map()) as Job;
    const fees = plan.items.reduce((sum, i) => sum + BigInt(i.estimatedFee ?? '0'), 0n);
    expect(BigInt(plan.funding?.totalEstimatedGas ?? '0') - fees).toBe((245_520n + 21_000n) * GAS_PRICE);
    s.engine.start(id);
    await s.engine.idle();
    expect((s.store.fullJob(id, new Map()) as Job).status).toBe('completed');
    const limits = s.db.prepare("SELECT to_addr, gas_limit FROM txs WHERE purpose = 'fund'").all() as { to_addr: string; gas_limit: string }[];
    expect(Object.fromEntries(limits.map((t) => [t.to_addr, Number(t.gas_limit)]))).toEqual({ [fresh.address]: 245_520, [old.address]: 21_000 });
    // The master wallet is in use, so the sweep still empties both wallets completely.
    for (const w of [fresh, old]) expect(await local.balance(w.address)).toBe(0n);
  });

  it('a network with changing gas gets a buffer on every plain transfer', async () => {
    const arbitrum = await TestChain.start({ chainId: 42161 });
    open.push({ stop: () => arbitrum.stop() });
    const s = servicesFor(42161, arbitrum.url);
    const usd = await arbitrum.deploy('TestToken', ['USD Coin', 'USDC', 6]);
    const [w, dest] = newWallets(2) as [TestWallet, TestWallet];
    const master = newWallet();
    await arbitrum.setBalance(master.address, BNB);
    await arbitrum.mint(usd, w.address, 9n);
    s.importWallets(w.hex, false);
    s.setMaster({ privateKey: master.hex });
    const job = await run(s, usd, [w], dest.address);
    expect(job.status).toBe('completed');
    // Limit 25,200 and 21,000 used: the difference comes back to the wallet and stays there.
    expect(await arbitrum.balance(w.address)).toBe(4_200n * GAS_PRICE);
  });
});

describe('tokens and data of older versions', () => {
  it('a contract that is the coin itself cannot be used as a token', async () => {
    const chain = await TestChain.start({ chainId: 137 });
    open.push({ stop: () => chain.stop() });
    const s = servicesFor(137, chain.url);
    expect(await codeOf(() => s.portfolio.addCustomToken(137, '0x0000000000000000000000000000000000001010'))).toBe('COIN_AS_TOKEN');
    // The address means nothing special elsewhere.
    expect(await codeOf(() => s.portfolio.addCustomToken(56, 'abc'))).not.toBe('COIN_AS_TOKEN');
  });

  it('settings and the price of version 1 become those of BNB Smart Chain', async () => {
    const local = await TestChain.start();
    const rig = new Rig(local);
    open.push({ stop: () => local.stop() }, { stop: () => rig.dispose() });
    const { db } = rig.services;
    const old = { ...DEFAULT_SETTINGS, activeChainId: 97, gas: { ...DEFAULT_SETTINGS.gas, maxGasPriceGwei: '3', masterReserveBnb: '0.02' } };
    db.exec("DELETE FROM settings; PRAGMA user_version = 2;");
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('app', JSON.stringify(old));
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('bnb_price', '612.5');
    await rig.restart();
    const { settings, portfolio } = rig.services;
    expect(settings.activeChainId).toBe(97);
    for (const id of [56, 97]) expect(settings.get(id).gas).toMatchObject({ maxGasPriceGwei: '3', masterReserveBnb: '0.02' });
    expect(settings.get(1).gas).toMatchObject({ maxGasPriceGwei: '30', masterReserveBnb: '0.002' });
    expect(portfolio.portfolio(56).nativePriceUsd).toBe('612.5');
    expect(portfolio.portfolio(1).nativePriceUsd).toBeNull();
  });
});
