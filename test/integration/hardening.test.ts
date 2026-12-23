/** Regression tests for issues found in the pre-release security review, against a local test chain. */

import { rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../server/app.ts';
import { AppError } from '../../server/core/errors.ts';
import type { FetchLike } from '../../server/core/indexers.ts';
import { RpcPool } from '../../server/core/rpc.ts';
import { DEFAULT_SETTINGS } from '../../server/core/settings.ts';
import { Services } from '../../server/services.ts';
import type { Address } from '../../shared/types.ts';
import { newWallet, Rig, testConfig, until } from '../helpers/rig.ts';
import type { TestWallet } from '../helpers/rig.ts';
import { BNB, FaultyRpc, TestChain } from '../helpers/testchain.ts';

const USDT = 10n ** 18n;
const HOST = 'localhost:3000';
/** First default account of Anvil/Hardhat. Its private key is published in their documentation. */
const PUBLIC_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const PUBLIC_ADDRESS: Address = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const SEED = 'test test test test test test test test test test test junk';

const codeOf = async (fn: () => unknown): Promise<string> => {
  try {
    await fn();
    return 'no error';
  } catch (err) {
    return err instanceof AppError ? err.code : `not an AppError: ${String(err)}`;
  }
};
const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

let chain: TestChain;
let usdt: Address;
const crashDirs: string[] = [];
beforeAll(async () => {
  chain = await TestChain.start();
  usdt = await chain.deploy('TestToken', ['Tether USD', 'USDT', 18]);
});
afterAll(async () => {
  await chain.stop();
  for (const d of crashDirs) rmSync(d, { recursive: true, force: true });
});

describe('API guard', () => {
  let rig: Rig;
  let app: FastifyInstance;
  beforeEach(() => {
    rig = new Rig(chain);
    app = buildApp(rig.services, { webDir: null });
  });
  afterEach(async () => {
    await app.close();
    await rig.dispose();
  });

  it.each(['/%61pi/state', '/api%2Fstate', '/a%70i/wallets', `http://${HOST}/api/state`])(
    'a differently spelled path (%s) does not skip the session token',
    async (url) => {
      const bare = await app.inject({ method: 'GET', url, headers: { host: HOST } });
      expect([403, 404]).toContain(bare.statusCode);
      const crossSite = await app.inject({ method: 'GET', url, headers: { host: HOST, 'sec-fetch-site': 'cross-site' } });
      expect([403, 404]).toContain(crossSite.statusCode);
    },
  );

  it('API answers are never cached, however the path is spelled', async () => {
    const headers = { host: HOST, 'x-bmw-token': rig.services.csrfToken };
    const r = await app.inject({ method: 'GET', url: '/%61pi/state', headers });
    if (r.statusCode === 200) expect(r.headers['cache-control']).toBe('no-store');
  });

  it('an empty settings body is a bad request, not an internal error', async () => {
    const headers = { host: HOST, 'x-bmw-token': rig.services.csrfToken, 'content-type': 'application/json' };
    for (const payload of ['null', '[]', '"x"', '5']) {
      expect((await app.inject({ method: 'PUT', url: '/api/settings', headers, payload })).statusCode, payload).toBe(400);
    }
  });

  it('a seed phrase cannot be saved as a wallet label', async () => {
    const w = newWallet();
    rig.importWallets([w]);
    const headers = { host: HOST, 'x-bmw-token': rig.services.csrfToken };
    const r = await app.inject({ method: 'POST', url: '/api/wallets/label', headers, payload: { address: w.address, label: SEED } });
    expect(r.statusCode).toBe(400);
    expect(r.body).not.toContain('junk');
    expect(rig.services.portfolio.labels().get(w.address)).toBe('');
  });
});

describe('transactions', () => {
  let proxy: FaultyRpc;
  let rig: Rig;
  let dest: TestWallet;
  let w: TestWallet;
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

  /** The node receives and mines the transfer, but the process dies before it can note that. */
  async function dieAfterTransferWasMined(planId: string): Promise<void> {
    let dir: string | null = null;
    proxy.intercept = (c) => {
      if (dir) return 'hang';
      if (c.method !== 'eth_sendRawTransaction') return 'pass';
      const signed = rig.services.store.unresolvedTxs().find((t) => t.status === 'signed');
      if (signed?.purpose !== 'transfer') return 'pass';
      dir = rig.snapshotDisk();
      return 'swallow';
    };
    rig.services.engine.start(planId);
    await until(() => dir !== null, 'transfer sent');
    await new Promise((r) => setTimeout(r, 200));
    const old = rig.services;
    crashDirs.push(dir as unknown as string);
    await rig.rebootFrom(dir as unknown as string, proxy.url);
    await old.close();
    proxy.intercept = () => 'pass';
    expect(await chain.tokenBalance(usdt, dest.address)).toBe(10n * USDT);
  }

  it.each([
    ['cannot be read at that moment', { status: 503 }],
    ['is not yet known to the node that answers', { result: null }],
  ])('after a crash, a transfer whose receipt %s is not sent a second time', async (_name, answer) => {
    const plan = await rig.plan(usdt, [w], dest.address, { mode: 'fixed', fixedAmount: 10n * USDT });
    await dieAfterTransferWasMined(plan.id);

    rig.importWallets([w]);
    rig.services.setMaster({ privateKey: rig.master.hex });
    let blocked = 3;
    proxy.intercept = (c) => (c.method === 'eth_getTransactionReceipt' && blocked-- > 0 ? answer : 'pass');
    rig.services.engine.resume(plan.id);
    await rig.services.engine.idle();

    expect(await chain.tokenBalance(usdt, dest.address)).toBe(10n * USDT);
    expect(rig.item(plan.id, w)).toMatchObject({ status: 'completed', transferState: 'success' });
  });

  it('cancelling after a crash does not claim that a mined transfer was never sent', async () => {
    const plan = await rig.plan(usdt, [w], dest.address, { mode: 'fixed', fixedAmount: 10n * USDT });
    await dieAfterTransferWasMined(plan.id);
    await rig.services.engine.cancel(plan.id);
    const item = rig.item(plan.id, w);
    expect(item.transferState).toBe('success');
    expect(item.txs.find((t) => t.purpose === 'transfer')?.status).toBe('success');
  });

  it('cancelling is refused while the network cannot say whether a signed transfer went out', async () => {
    const plan = await rig.plan(usdt, [w], dest.address, { mode: 'fixed', fixedAmount: 10n * USDT });
    await dieAfterTransferWasMined(plan.id);
    proxy.intercept = () => ({ status: 503 });
    expect(await codeOf(() => rig.services.engine.cancel(plan.id))).not.toBe('no error');
    expect(rig.job(plan.id).status).toBe('interrupted');
  });

  it('a token that asks for an absurd amount of gas is refused in the preview', async () => {
    proxy.intercept = (c) => (c.method === 'eth_estimateGas' ? { result: '0x2faf080' } : 'pass');
    const plan = await rig.plan(usdt, [w], dest.address);
    expect(plan.items[0]?.status).toBe('ineligible');
    expect(plan.totals.eligible).toBe(0);
  });

  it('a token that raises its gas use after the preview cannot drain the Master Gas Wallet', async () => {
    const plan = await rig.plan(usdt, [w], dest.address);
    expect(plan.totals.eligible).toBe(1);
    proxy.intercept = (c) => (c.method === 'eth_estimateGas' ? { result: '0x2faf080' } : 'pass');
    const job = await rig.execute(plan.id);
    expect(job.items[0]?.status).toBe('failed');
    expect(await chain.txCount(rig.master.address)).toBe(0);
    expect(await chain.balance(rig.master.address)).toBe(BNB);
  });
});

describe('publicly known test keys on BNB Smart Chain mainnet (chain ID 56, local node)', () => {
  let main: TestChain;
  let token: Address;
  beforeAll(async () => {
    main = await TestChain.start({ chainId: 56 });
    token = await main.deploy('TestToken', ['Tether USD', 'USDT', 18]);
  });
  afterAll(() => main.stop());

  const offline: FetchLike = async () => json({ error: 'offline' }, 503);
  const services = (fetchFn: FetchLike = offline): Services => {
    const s = new Services(testConfig('', { localRpcUrl: chain.url, envRpcUrls: { 56: [main.url], 97: [] } }), {
      dbPath: ':memory:',
      fetchFn,
      pollMs: 40,
      openQuota: [],
      limitPauseMs: 0,
    });
    s.updateSettings({ ...DEFAULT_SETTINGS, rpc: { requestsPerSecond: 200, timeoutMs: 3000, useDefaultRpcs: false } });
    return s;
  };
  const request = (sources: Address[], destination: Address) => ({
    token,
    sources,
    destination,
    mode: 'max' as const,
    fixedAmount: null,
    minBalance: null,
    autoFund: false,
    autoSweep: false,
    concurrency: 1,
  });

  it('cannot be used as a destination', async () => {
    const s = services();
    const w = newWallet();
    s.importWallets(w.hex, false);
    expect(await codeOf(() => s.planner.planTransfer(56, request([w.address], PUBLIC_ADDRESS)))).toBe('BAD_DESTINATION');
    expect(await codeOf(() => s.planner.planNativeTransfer(56, request([w.address], PUBLIC_ADDRESS)))).toBe('BAD_DESTINATION');
    await s.close();
  });

  it('a key loaded on a test network is useless after switching to mainnet', async () => {
    const s = services();
    const weak = `0x${'1'.padStart(64, '0')}`;
    s.updateSettings({ ...s.settings.get(), activeChainId: 31337 });
    s.importWallets(`${PUBLIC_KEY}\n${weak}`, false);
    s.setMaster({ privateKey: PUBLIC_KEY });
    s.updateSettings({ ...s.settings.get(), activeChainId: 56 });

    const wallets = s.portfolio.walletAddresses();
    for (const a of wallets) {
      await main.mint(token, a, USDT);
      await main.setBalance(a, BNB);
    }
    const dest = newWallet().address;
    const id = await s.planner.planTransfer(56, request(wallets, dest));
    expect(s.store.items(id).map((i) => i.status)).toEqual(['ineligible', 'ineligible']);
    expect(await codeOf(() => s.planner.planTransfer(56, { ...request(wallets, dest), autoFund: true }))).toBe('PUBLIC_KEY');
    expect(await codeOf(() => s.planner.planSweep(56, wallets, 1))).toBe('PUBLIC_KEY');
    expect(await codeOf(() => s.setMaster({ address: PUBLIC_ADDRESS }))).toBe('PUBLIC_KEY');
    await s.close();
  });

  it('every outside data request refuses redirects, so API keys and addresses stay with the chosen host', async () => {
    const seen: [string, string | undefined][] = [];
    const s = services(async (url, init) => {
      seen.push([new URL(url).host, init?.redirect]);
      return json({}, 503);
    });
    for (const name of ['moralis', 'ankr', 'nodereal', 'binplorer'] as const) s.setApiKey(name, 'api-key-value');
    s.importWallets(newWallet().hex, false);
    await s.portfolio.scan(56, { discover: true });
    expect(new Set(seen.map(([host]) => host)).size).toBeGreaterThanOrEqual(6);
    for (const [host, redirect] of seen) expect(redirect, host).toBe('error');
    await s.close();
  });

  it('a provider that echoes the API key in its error does not get it onto the screen', async () => {
    const key = 'my secret/key+value';
    const s = services(async (url) =>
      url.includes('ankr.com') || (url.includes('binplorer') && !url.includes('apiKey=freekey'))
        ? json({ error: { message: `key ${key} (${encodeURIComponent(key)}) is out of quota` } })
        : json({}, 503),
    );
    s.setApiKey('ankr', key);
    s.setApiKey('binplorer', key);
    s.importWallets(newWallet().hex, false);
    await s.portfolio.scan(56, { discover: true });
    const shown = JSON.stringify(s.state().scan);
    expect(shown).toContain('out of quota');
    expect(shown).not.toContain(key);
    expect(shown).not.toContain(encodeURIComponent(key));
    await s.close();
  });
});

describe('an RPC address that is not an honest RPC', () => {
  let answer: (res: ServerResponse) => void;
  const server = createServer((_req, res) => answer(res));
  beforeAll(() => new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready)));
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });
  const probe = async (): Promise<unknown> => {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const pool = new RpcPool({ chainId: 56, urls: [{ url, custom: true }], timeoutMs: 10_000, requestsPerSecond: 100 });
    return (await pool.probe()).endpoints;
  };

  it('is cut off when it never stops sending', async () => {
    let sentMb = 0;
    answer = (res) => {
      const chunk = Buffer.alloc(1024 * 1024, '0');
      res.write('{"jsonrpc":"2.0","id":1,"result":"0x');
      const send = (): void => {
        while (!res.destroyed && sentMb < 2000) {
          sentMb++;
          if (!res.write(chunk)) return void res.once('drain', send);
        }
      };
      send();
    };
    expect(await probe()).toMatchObject([{ healthy: false, error: 'The response is too large' }]);
    // The rest is what the connection had buffered.
    expect(sentMb).toBeLessThan(100);
  });

  it('gets a clear error when it answers "null"', async () => {
    answer = (res) => res.end('null');
    expect(await probe()).toMatchObject([{ healthy: false, error: 'HTTP 200, the response has no result' }]);
  });
});
