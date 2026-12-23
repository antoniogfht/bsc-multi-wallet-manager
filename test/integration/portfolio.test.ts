/** On-chain balance scan, token discovery through (mocked) indexers, and prices. */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fetchTokenList, INDEXERS, openBinance, openExplorer, SourceLimitError } from '../../server/core/indexers.ts';
import type { FetchLike } from '../../server/core/indexers.ts';
import { buildNetworks } from '../../server/core/networks.ts';
import type { NetworkDef } from '../../server/core/networks.ts';
import { fetchPrices } from '../../server/core/prices.ts';
import { DEFAULT_SETTINGS } from '../../server/core/settings.ts';
import { Services } from '../../server/services.ts';
import type { Address, IndexerName } from '../../shared/types.ts';
import type { ServiceOptions } from '../../server/services.ts';
import { newWallet, newWallets, Rig, testConfig, until } from '../helpers/rig.ts';
import type { TestWallet } from '../helpers/rig.ts';
import { BNB, FaultyRpc, TestChain } from '../helpers/testchain.ts';

const network = (id: number): NetworkDef => buildNetworks(null).get(id) as NetworkDef;
const BSC_PRICES = { coin: 'binancecoin', llama: 'bsc', dex: 'bsc' };

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

let chain: TestChain;
beforeAll(async () => {
  // Chain ID 56 on the local machine: runs the Mainnet code path without touching the real network.
  chain = await TestChain.start({ chainId: 56 });
});
afterAll(() => chain.stop());

function mainnetServices(fetchFn: FetchLike, rpc = chain.url, options: ServiceOptions = {}): Services {
  const s = new Services(testConfig('', { localRpcUrl: null, envRpcUrls: { 56: [rpc], 97: [] } }), {
    dbPath: ':memory:',
    fetchFn,
    pollMs: 40,
    openQuota: [],
    limitPauseMs: 0,
    ...options,
  });
  s.updateSettings({
    ...DEFAULT_SETTINGS,
    rpc: { requestsPerSecond: 200, timeoutMs: 3000, useDefaultRpcs: false },
  });
  return s;
}

const noNetwork: FetchLike = async () => json({ error: 'offline' }, 503);
const load = (s: Services, wallets: TestWallet[]): void => {
  const r = s.importWallets(wallets.map((w) => w.hex).join('\n'), false);
  expect(r.errors).toEqual([]);
};

describe('on-chain balance scan', () => {
  let services: Services;
  beforeEach(() => {
    services = mainnetServices(noNetwork);
  });
  afterEach(() => services.close());

  it('reads BNB and tokens with different decimals correctly and totals them per token', async () => {
    const [a, b] = newWallets(2) as [TestWallet, TestWallet];
    load(services, [a, b]);
    const t6 = await chain.deploy('LegacyToken');
    const t18 = await chain.deploy('TestToken', ['Alpha', 'ALP', 18]);
    await chain.mint(t6, a.address, 1_500_000n);
    await chain.mint(t6, b.address, 1n);
    await chain.mint(t18, a.address, 123_456_789_012_345_678_901n);
    await chain.setBalance(a.address, BNB + 1n);
    for (const t of [t6, t18]) await services.portfolio.addCustomToken(56, t);
    await services.portfolio.scan(56, { discover: false });

    const p = services.portfolio.portfolio(56);
    const find = (t: Address): (typeof p.tokens)[number] | undefined => p.tokens.find((x) => x.address === t);
    expect(find(t6)).toMatchObject({ symbol: 'LEG', name: 'Legacy Token', decimals: 6, total: '1500001' });
    expect(find(t6)?.holders).toHaveLength(2);
    expect(find(t18)?.total).toBe('123456789012345678901');
    expect(p.nativeTotal).toBe((BNB + 1n).toString());
    const rows = services.portfolio.listWallets(56);
    expect(rows[0]).toMatchObject({ bnb: (BNB + 1n).toString(), tokenCount: 2, scanError: null });
    expect(rows[1]).toMatchObject({ bnb: '0', tokenCount: 1 });
  });

  it('a malicious token that burns all gas does not damage the balances of other tokens', async () => {
    const w = newWallet();
    load(services, [w]);
    const good = await chain.deploy('TestToken', ['Good', 'GOOD', 18]);
    const bomb = await chain.deploy('GasBombToken');
    await chain.mint(good, w.address, 42n);
    await services.portfolio.addCustomToken(56, bomb);
    await services.portfolio.addCustomToken(56, good);
    await services.portfolio.scan(56, { discover: false });
    expect(services.portfolio.portfolio(56).tokens.find((t) => t.address === good)?.total).toBe('42');
    expect(services.portfolio.listWallets(56)[0]?.scanError).toContain('Tokens that could not be read: 1');
  });

  it('when the RPC is lost, keeps the old balances and reports the error instead of showing 0', async () => {
    const proxy = await FaultyRpc.start(chain.url);
    const s = mainnetServices(noNetwork, proxy.url);
    const w = newWallet();
    load(s, [w]);
    await chain.setBalance(w.address, 777n);
    await s.portfolio.scan(56, { discover: false });
    proxy.intercept = () => ({ status: 503 });
    await s.portfolio.scan(56, { discover: false });
    expect(s.portfolio.scanState.error).toContain('Could not connect to any RPC');
    expect(s.portfolio.listWallets(56)[0]).toMatchObject({ bnb: '777' });
    expect(s.portfolio.listWallets(56)[0]?.scanError).toBeTruthy();
    await s.close();
    await proxy.stop();
  });

  it('refuses addresses that are not tokens', async () => {
    await expect(services.portfolio.addCustomToken(56, 'abc')).rejects.toThrow(/Invalid/);
    await expect(services.portfolio.addCustomToken(56, newWallet().address)).rejects.toThrow(/is not a smart contract/);
    const notToken = await chain.deploy('MiniMulticall3');
    await expect(services.portfolio.addCustomToken(56, notToken)).rejects.toThrow(/is not a token/);
  });

  it('a network without Multicall3 still reads every balance', async () => {
    const bare = await TestChain.start({ chainId: 56 });
    await bare.rpc('anvil_setCode', ['0xcA11bde05977b3631167028862bE2a173976CA11', '0x']);
    const s = mainnetServices(noNetwork, bare.url);
    const w = newWallet();
    load(s, [w]);
    const t = await bare.deploy('TestToken', ['Solo', 'SOLO', 18]);
    await bare.mint(t, w.address, 9n);
    await bare.setBalance(w.address, 5n);
    await s.portfolio.addCustomToken(56, t);
    await s.portfolio.scan(56, { discover: false });
    expect(s.portfolio.portfolio(56).tokens.find((x) => x.address === t)?.total).toBe('9');
    expect(s.portfolio.listWallets(56)[0]?.bnb).toBe('5');
    await s.close();
    await bare.stop();
  });
});

describe('token discovery', () => {
  it('an indexer finds unknown tokens; balances come from the blockchain, the indexer is not trusted', async () => {
    const w = newWallet();
    const rare = await chain.deploy('TestToken', ['Rare', 'RARE', 4]);
    const listed = await chain.deploy('TestToken', ['Listed', 'LIST', 18]);
    await chain.mint(rare, w.address, 12_345n);
    await chain.mint(listed, w.address, 8n);
    const requests: string[] = [];
    const fetchFn: FetchLike = async (url, init) => {
      requests.push(url + String(init?.body ?? ''));
      if (url.includes('deep-index.moralis.io')) {
        expect((init?.headers as Record<string, string>)['X-API-Key']).toBe('moralis-key');
        return json({ cursor: null, result: [{ token_address: rare.toLowerCase(), balance: '999999999', native_token: false }] });
      }
      if (url.includes('pancakeswap')) return json({ tokens: [{ chainId: 56, address: listed }, { chainId: 1, address: rare }] });
      if (url.includes('llama.fi')) {
        return json({ coins: { 'coingecko:binancecoin': { price: 450.5, confidence: 0.99 }, [`bsc:${rare}`]: { price: 2, confidence: 0.99 } } });
      }
      if (url.includes('dexscreener')) return json([]);
      throw new Error(`Unexpected URL: ${url}`);
    };
    const s = mainnetServices(fetchFn);
    load(s, [w]);
    s.setApiKey('moralis', 'moralis-key');
    await s.portfolio.scan(56, { discover: true });
    const p = s.portfolio.portfolio(56);
    expect(p.tokens.find((t) => t.address === rare)).toMatchObject({ source: 'indexer', total: '12345', totalUsdMicros: '2469000' });
    expect(p.tokens.find((t) => t.address === listed)).toMatchObject({ source: 'list', total: '8', totalUsdMicros: null });
    // The private key never appears in any outgoing request.
    expect(requests.join('\n').toLowerCase()).not.toContain(w.hex.slice(2));
    // Wallet addresses go only to the indexer, never to the price APIs or the token list.
    for (const r of requests) if (!r.includes('moralis')) expect(r.toLowerCase()).not.toContain(w.address.toLowerCase());
    await s.close();
  });

  it('every external source fails: still works with user-added tokens and names the failed sources', async () => {
    const s = mainnetServices(noNetwork);
    const w = newWallet();
    load(s, [w]);
    const t = await chain.deploy('TestToken', ['Own', 'OWN', 18]);
    await chain.mint(t, w.address, 3n);
    await s.portfolio.addCustomToken(56, t);
    await s.portfolio.scan(56, { discover: true });
    expect(s.portfolio.scanState.error).toBeNull();
    const warnings = s.portfolio.scanState.warnings.join(' ');
    expect(warnings).toContain('Binplorer failed for 1/1 wallets');
    expect(warnings).toContain('Binance Web3 failed for 1/1 wallets');
    expect(s.portfolio.portfolio(56)).toMatchObject({ coverage: { listed: 0, truncated: 0 } });
    expect(s.portfolio.portfolio(56).tokens.find((x) => x.address === t)?.total).toBe('3');
    await s.close();
  });

  const wallet = '0x1111111111111111111111111111111111111111' as const;
  const tokenA = '0x55d398326f99059fF775485246999027B3197955' as const;
  const tokenB = '0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82' as const;
  const run = (name: IndexerName, fetchFn: FetchLike): Promise<Address[]> => {
    const ix = INDEXERS.find((i) => i.name === name);
    if (!ix) throw new Error('missing indexer');
    return ix.discover(wallet, network(56), 'KEY', fetchFn);
  };

  it('Moralis: follows the cursor to the last page', async () => {
    const urls: URL[] = [];
    const out = await run('moralis', async (url) => {
      urls.push(new URL(url));
      return urls.length === 1
        ? json({ cursor: 'trang2', result: [{ token_address: tokenA }] })
        : json({ cursor: null, result: [{ token_address: tokenB }, { token_address: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', native_token: true }] });
    });
    expect(out).toEqual([tokenA, tokenB]);
    expect(urls[0]?.searchParams.get('chain')).toBe('bsc');
    expect(urls[1]?.searchParams.get('cursor')).toBe('trang2');
  });

  it('Ankr: always turns onlyWhitelisted off, so less common tokens are not missed', async () => {
    const bodies: { params: Record<string, unknown> }[] = [];
    const out = await run('ankr', async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)) as { params: Record<string, unknown> });
      return json({ result: { nextPageToken: bodies.length === 1 ? 'p2' : '', assets: [{ contractAddress: bodies.length === 1 ? tokenA : tokenB }, {}] } });
    });
    expect(out).toEqual([tokenA, tokenB]);
    expect(bodies[0]?.params).toMatchObject({ blockchain: 'bsc', onlyWhitelisted: false });
    expect(bodies[1]?.params['pageToken']).toBe('p2');
  });

  it('NodeReal: hex paging by totalCount', async () => {
    const pages: unknown[] = [];
    const out = await run('nodereal', async (_url, init) => {
      const { params } = JSON.parse(String(init?.body)) as { params: unknown[] };
      pages.push(params[1]);
      return json({ result: { totalCount: '0x78', details: [{ tokenAddress: pages.length === 1 ? tokenA : tokenB }] } });
    });
    expect(pages).toEqual(['0x1', '0x2']);
    expect(out).toEqual([tokenA, tokenB]);
  });

  it('indexer errors do not reveal the API key', async () => {
    for (const name of ['moralis', 'ankr', 'nodereal', 'binplorer'] as const) {
      for (const status of [401, 429, 500]) {
        const err = await run(name, async () => json({}, status)).catch((e: unknown) => e as Error);
        expect((err as Error).message).not.toContain('KEY');
      }
    }
  });

  it('a public token list gives only the tokens of the selected network', async () => {
    const list = { title: 'Uniswap token list', url: 'https://tokens.uniswap.org/' };
    const tokens = [{ chainId: 1, address: tokenA }, { chainId: 10, address: tokenB }, { chainId: 1, address: 'broken' }];
    expect(await fetchTokenList(list, 1, async () => json({ tokens }))).toEqual([tokenA]);
    expect(network(97).sources.list).toBeUndefined();
  });
});

const walletIn = (url: string): string => (/0x[0-9a-fA-F]{40}/.exec(url)?.[0] ?? '').toLowerCase();
const binplorer = (...tokens: string[]): Response =>
  json({ tokens: tokens.map((address) => ({ tokenInfo: { address: address.toLowerCase() }, rawBalance: '1' })) });
const binance = (...tokens: string[]): Response =>
  json({ code: '000000', data: { list: tokens.map((contractAddress) => ({ contractAddress })) } });

/** Answers for URLs that are not token sources: an empty PancakeSwap list and no prices. */
const others = (url: string): Response => (url.includes('pancakeswap') ? json({ tokens: [] }) : url.includes('llama') ? json({ coins: {} }) : json([]));

describe('lists every token of a wallet without an API key', () => {
  it('merges Binplorer and Binance, reads balances on-chain, and the private key never leaves the computer', async () => {
    const w = newWallet();
    const rare = await chain.deploy('TestToken', ['苹果人生', '苹果人生', 18]);
    const priced = await chain.deploy('TestToken', ['Priced', 'PRC', 6]);
    const gone = await chain.deploy('TestToken', ['Gone', 'GONE', 18]);
    await chain.mint(rare, w.address, 7n * BNB);
    await chain.mint(priced, w.address, 5n);
    const requests: string[] = [];
    const s = mainnetServices(async (url, init) => {
      requests.push(url + JSON.stringify(init?.headers ?? {}) + String(init?.body ?? ''));
      if (url.includes('binplorer')) return binplorer(rare, gone);
      if (url.includes('binance.com')) return binance(priced);
      return others(url);
    });
    load(s, [w]);
    await s.portfolio.scan(56, { discover: true });
    const p = s.portfolio.portfolio(56);
    expect(s.portfolio.scanState).toMatchObject({ error: null, warnings: [] });
    expect(p.tokens.filter((t) => t.holders.length > 0).map((t) => t.symbol).sort()).toEqual(['PRC', '苹果人生']);
    expect(p.tokens.find((t) => t.address === rare)).toMatchObject({ total: (7n * BNB).toString(), source: 'indexer', suspicious: false });
    expect(p.coverage).toEqual({ listed: 1, truncated: 0 });
    expect(requests.join('\n').toLowerCase()).not.toContain(w.hex.slice(2));
    for (const r of requests) {
      if (!/binplorer|web3\.binance/.test(r)) expect(r.toLowerCase()).not.toContain(w.address.toLowerCase());
    }
    await s.close();
  });

  it('a Master Gas Wallet outside the list is not sent out; with external sources off no address is sent at all', async () => {
    const w = newWallet();
    const master = newWallet();
    const asked: string[] = [];
    const s = mainnetServices(async (url) => {
      if (/binplorer|web3\.binance/.test(url)) asked.push(walletIn(url));
      return url.includes('binplorer') ? binplorer() : url.includes('binance.com') ? binance() : others(url);
    });
    load(s, [w]);
    s.setMaster({ privateKey: master.hex });
    await s.portfolio.scan(56, { discover: true });
    expect(new Set(asked)).toEqual(new Set([w.address.toLowerCase()]));

    asked.length = 0;
    s.updateSettings({ ...s.settings.get(), discovery: { usePancakeList: true, useIndexers: false } });
    await s.portfolio.scan(56, { discover: true });
    expect(asked).toEqual([]);
    expect(s.portfolio.scanState.warnings.join(' ')).toContain('External data sources are off');
    await s.close();
  });

  it('one failing source does not hide tokens from the other; if Binplorer is complete, Binance errors are not reported', async () => {
    const w = newWallet();
    const t = await chain.deploy('TestToken', ['T', 'TTT', 18]);
    await chain.mint(t, w.address, 1n);
    let broken = 'binance.com';
    const s = mainnetServices(async (url) => {
      if (url.includes(broken)) return json({}, 500);
      return url.includes('binplorer') ? binplorer(t) : url.includes('binance.com') ? binance(t) : others(url);
    });
    load(s, [w]);
    await s.portfolio.scan(56, { discover: true });
    expect(s.portfolio.scanState.warnings).toEqual([]);
    expect(s.portfolio.portfolio(56).tokens.find((x) => x.address === t)?.total).toBe('1');

    broken = 'binplorer';
    await s.portfolio.scan(56, { discover: true });
    expect(s.portfolio.scanState.warnings).toHaveLength(1);
    expect(s.portfolio.scanState.warnings[0]).toContain('Binplorer failed for 1/1 wallets');
    expect(s.portfolio.portfolio(56).tokens.find((x) => x.address === t)?.total).toBe('1');
    await s.close();
  });

  it("the user's API key comes first; free sources only fill in for wallets where it failed", async () => {
    const [a, b] = newWallets(2) as [TestWallet, TestWallet];
    const keyed: string[] = [];
    const free: string[] = [];
    const s = mainnetServices(async (url) => {
      if (!url.includes('binplorer')) return url.includes('binance.com') ? binance() : others(url);
      const key = new URL(url).searchParams.get('apiKey');
      if (key === 'freekey') {
        free.push(walletIn(url));
        return binplorer();
      }
      expect(key).toBe('own-api-key');
      keyed.push(walletIn(url));
      return walletIn(url) === a.address.toLowerCase() ? binplorer() : json({}, 500);
    });
    load(s, [a, b]);
    s.setApiKey('binplorer', 'own-api-key');
    await s.portfolio.scan(56, { discover: true });
    expect(keyed).toHaveLength(2);
    expect(free).toEqual([b.address.toLowerCase()]);
    expect(s.portfolio.portfolio(56).coverage.listed).toBe(2);
    expect(JSON.stringify(s.portfolio.scanState)).not.toContain('own-api-key');
    await s.close();
  });

  it('quota runs out halfway: says how many wallets are left, and the next scan continues with exactly those', async () => {
    const wallets = newWallets(5);
    const asked: string[] = [];
    const s = mainnetServices(
      async (url) => {
        if (url.includes('binplorer')) {
          asked.push(walletIn(url));
          return binplorer();
        }
        return url.includes('binance.com') ? binance() : others(url);
      },
      chain.url,
      { openQuota: [{ limit: 3, ms: 3_600_000 }] },
    );
    load(s, wallets);
    await s.portfolio.scan(56, { discover: true });
    expect(asked).toHaveLength(3);
    expect(s.portfolio.scanState.error).toBeNull();
    expect(s.portfolio.scanState.warnings.join(' ')).toMatch(/not yet checked for new tokens: 2\..*about 60 min/);
    expect(s.portfolio.portfolio(56).coverage.listed).toBe(3);
    await s.close();
  });

  it('wallets that were never checked come first in the next scan', async () => {
    const wallets = newWallets(4);
    const asked: string[] = [];
    let limited = false;
    const s = mainnetServices(async (url) => {
      if (!url.includes('binplorer')) return url.includes('binance.com') ? binance() : others(url);
      if (limited) return json({ error: { code: 429, message: 'limit' } }, 429);
      asked.push(walletIn(url));
      limited = asked.length === 2;
      return binplorer();
    });
    load(s, wallets);
    await s.portfolio.scan(56, { discover: true });
    expect(s.portfolio.scanState.warnings.join(' ')).toContain('Wallets not yet checked for new tokens: 2');
    const first = [...asked];
    asked.length = 0;
    limited = false;
    await s.portfolio.scan(56, { discover: true });
    expect(new Set([...first, ...asked])).toEqual(new Set(wallets.map((w) => w.address.toLowerCase())));
    await s.close();
  });

  it('after a temporary rate limit, waits and retries the same wallet', async () => {
    const wallets = newWallets(2);
    const asked: string[] = [];
    let limits = 1;
    const s = mainnetServices(async (url) => {
      if (!url.includes('binplorer')) return url.includes('binance.com') ? binance() : others(url);
      asked.push(walletIn(url));
      return limits-- > 0 ? json({}, 429) : binplorer();
    });
    load(s, wallets);
    await s.portfolio.scan(56, { discover: true });
    expect(asked).toHaveLength(3);
    expect(asked[0]).toBe(asked[1]);
    expect(s.portfolio.scanState.warnings).toEqual([]);
    await s.close();
  });

  it('a wallet with 100 tokens or more: says the list may be incomplete', async () => {
    const w = newWallet();
    const fake = Array.from({ length: 100 }, () => newWallet().address);
    const s = mainnetServices(async (url) =>
      url.includes('binplorer') ? binplorer(...fake) : url.includes('binance.com') ? binance() : others(url),
    );
    load(s, [w]);
    await s.portfolio.scan(56, { discover: true });
    expect(s.portfolio.scanState.warnings.join(' ')).toContain('Wallets with 100 tokens or more: 1');
    expect(s.portfolio.portfolio(56).coverage).toEqual({ listed: 1, truncated: 1 });
    // Addresses that are not real tokens must not be shown.
    expect(s.portfolio.portfolio(56).tokens.some((t) => fake.includes(t.address))).toBe(false);
    await s.close();
  });

  it('wallets imported during a scan are checked for tokens right after it', async () => {
    const [a, b] = newWallets(2) as [TestWallet, TestWallet];
    const t = await chain.deploy('TestToken', ['Late', 'LATE', 18]);
    await chain.mint(t, b.address, 9n);
    const gate: { open?: () => void } = {};
    const opened = new Promise<void>((r) => (gate.open = r));
    const s = mainnetServices(async (url) => {
      if (!url.includes('binplorer')) return url.includes('binance.com') ? binance() : others(url);
      if (walletIn(url) === a.address.toLowerCase()) await opened;
      return walletIn(url) === b.address.toLowerCase() ? binplorer(t) : binplorer();
    });
    load(s, [a]);
    s.portfolio.scanNewWallets(56, [a.address]);
    await until(() => s.portfolio.scanState.phase.includes('Binplorer'), 'the Binplorer step');
    load(s, [b]);
    s.portfolio.scanNewWallets(56, [b.address]);
    gate.open?.();
    await until(() => s.portfolio.portfolio(56).tokens.some((x) => x.address === t && x.total === '9'), 'the scan of the second wallet');
    await s.close();
  });

  it('closing the app while waiting for the quota stops at once and does not hang', async () => {
    const s = mainnetServices(
      async (url) => (url.includes('binplorer') ? binplorer() : url.includes('binance.com') ? binance() : others(url)),
      chain.url,
      { openQuota: [{ limit: 1, ms: 60_000 }] },
    );
    load(s, newWallets(2));
    s.portfolio.startScan(56, { discover: true });
    await until(() => s.portfolio.scanState.phase.includes('waiting'), 'the quota wait');
    const start = Date.now();
    await s.close();
    expect(Date.now() - start).toBeLessThan(3000);
  });

  it('reads the response format of each source correctly', async () => {
    const wallet = '0x8747f823D84572d64493F0ee9240dD5eB72a9B0A' as const;
    const token = '0xe340a07E5C02BAe32f3265dDFe1BEa52FF217cAE' as const;
    const urls: string[] = [];
    const openBinplorer = openExplorer({ title: 'Binplorer', host: 'api.binplorer.com' });
    expect(
      await openBinplorer.discover(wallet, async (url) => {
        urls.push(url);
        return binplorer(token, '0x0000000000000000000000000000000000000000', 'spam');
      }),
    ).toEqual([token]);
    expect(urls).toEqual([`https://api.binplorer.com/getAddressInfo/${wallet}?apiKey=freekey`]);
    expect(await openBinplorer.discover(wallet, async () => json({ ETH: {} }))).toEqual([]);
    expect(await openBinance.discover(wallet, async () => json({ code: '000000', data: { list: null } }))).toEqual([]);
    expect(await openBinance.discover(wallet, async () => binance(token))).toEqual([token]);
    await expect(openBinance.discover(wallet, async () => json({ code: '100004' }))).rejects.toBeInstanceOf(SourceLimitError);
    await expect(openBinance.discover(wallet, async () => json({ code: '999' }))).rejects.toThrow(/error code 999/);
    await expect(openBinplorer.discover(wallet, async () => json({}, 429))).rejects.toBeInstanceOf(SourceLimitError);
  });
});

describe('token prices', () => {
  const cake = '0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82' as const;
  const scam = '0x1111111111111111111111111111111111111111' as const;

  it('ignores low-confidence prices and thin liquidity pools', async () => {
    const r = await fetchPrices([cake, scam], BSC_PRICES, async (url) =>
      url.includes('llama')
        ? json({ coins: { [`bsc:${scam}`]: { price: 1_000_000, confidence: 0.2 }, 'coingecko:binancecoin': { price: 450, confidence: 1 } } })
        : json([
            { baseToken: { address: cake }, priceUsd: '1.5', liquidity: { usd: 900_000 } },
            { baseToken: { address: cake }, priceUsd: '9.9', liquidity: { usd: 6_000 } },
            { baseToken: { address: scam }, priceUsd: '1000000', liquidity: { usd: 12 } },
          ]),
    );
    expect(r.native?.usd).toBe('450');
    expect(r.tokens.get(cake)).toEqual({ usd: '1.5', source: 'DexScreener' });
    expect(r.tokens.has(scam)).toBe(false);
  });

  it('a failing price API does not break the scan', async () => {
    const r = await fetchPrices([cake], BSC_PRICES, () => Promise.reject(new Error('offline')));
    expect(r.tokens.size).toBe(0);
    expect(r.warnings).toHaveLength(2);
  });
});

describe('balances after a transaction', () => {
  it('are updated as soon as the batch ends', async () => {
    const local = await TestChain.start();
    const rig = new Rig(local);
    const [w, dest] = newWallets(2) as [TestWallet, TestWallet];
    await rig.setupMaster();
    rig.importWallets([w, dest]);
    const t = await local.deploy('TestToken', ['T', 'TTT', 18]);
    await local.mint(t, w.address, 50n);
    await rig.services.portfolio.addCustomToken(31337, t);
    await rig.services.portfolio.scan(31337, { discover: false });
    await rig.execute((await rig.plan(t, [w], dest.address)).id);
    const token = rig.services.portfolio.portfolio(31337).tokens.find((x) => x.address === t);
    expect(token?.holders).toMatchObject([{ wallet: dest.address, balance: '50' }]);
    await rig.dispose();
    await local.stop();
  });
});
