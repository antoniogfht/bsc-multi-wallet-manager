/** What is different in the web version. Chain ID 56 runs on this computer, the real network is not used. */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allowedServers, ANY_SERVER, contentPolicy, isAllowed, WEB_CHAINS } from '../../browser/networks.ts';
import { buildNetworks } from '../../server/core/networks.ts';
import { DEFAULT_SETTINGS, SettingsStore } from '../../server/core/settings.ts';
import { Services } from '../../server/services.ts';
import type { ServiceOptions } from '../../server/services.ts';
import type { ChainId } from '../../shared/types.ts';
import { newWallet, testConfig } from '../helpers/rig.ts';
import { BNB, TestChain } from '../helpers/testchain.ts';

let chain: TestChain;
beforeAll(async () => {
  chain = await TestChain.start({ chainId: 56 });
});
afterAll(() => chain.stop());

const json = (body: unknown): Response => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

function start(options: ServiceOptions): Services {
  return new Services(testConfig('', { localRpcUrl: null, envRpcUrls: { 56: [chain.url], 97: [] } }), {
    dbPath: ':memory:',
    openQuota: [],
    limitPauseMs: 0,
    ...options,
  });
}

describe('networks of the web version', () => {
  const servers = allowedServers(WEB_CHAINS, null);

  it('offers networks with real assets only and may not contact a test network', () => {
    const networks = buildNetworks(null);
    expect(WEB_CHAINS[0]).toBe(56);
    expect(WEB_CHAINS.length).toBeGreaterThan(10);
    expect(WEB_CHAINS.filter((id) => networks.get(id)?.isTest !== false)).toEqual([]);
    expect(servers.join(' ')).not.toMatch(/testnet|sepolia|127\.0\.0\.1|localhost/);
  });

  it('may contact every RPC and data source of its networks, and nothing else', () => {
    const networks = buildNetworks(null);
    const needed = WEB_CHAINS.flatMap((id) => {
      const n = networks.get(id);
      return n ? [...n.defaultRpcs, ...(n.sources.list ? [n.sources.list.url] : [])] : [];
    });
    expect(needed.filter((u) => !isAllowed(servers, u))).toEqual([]);
    for (const u of ['https://evil.example', 'http://eth.drpc.org', 'https://drpc.org.evil.example', 'https://evildrpc.org']) {
      expect(isAllowed(servers, u), u).toBe(false);
    }
  });

  it('sends policies that fit into a header of Cloudflare Pages', () => {
    expect(contentPolicy(servers).length).toBeLessThan(1800);
    expect(contentPolicy([])).toContain("connect-src 'self';");
    // Any https address, but nothing unencrypted and no scripts from elsewhere.
    expect(contentPolicy(ANY_SERVER)).toContain("connect-src 'self' https:;");
    expect(contentPolicy(ANY_SERVER)).toContain("script-src 'self' 'wasm-unsafe-eval';");
  });

  it('finds tokens without Binance Web3 and asks only servers the policy allows', async () => {
    const w = newWallet();
    const token = await chain.deploy('TestToken', ['Rare', 'RARE', 18]);
    await chain.mint(token, w.address, 3n * BNB);
    const asked = new Set<string>();
    const s = start({
      chains: WEB_CHAINS,
      askBinance: false,
      fetchFn: async (url) => {
        asked.add(new URL(url).origin);
        if (url.includes('binplorer')) return json({ tokens: [{ tokenInfo: { address: token }, rawBalance: '1' }] });
        return url.includes('pancakeswap') ? json({ tokens: [] }) : url.includes('llama') ? json({ coins: {} }) : json([]);
      },
    });
    s.updateSettings({ ...DEFAULT_SETTINGS, rpc: { requestsPerSecond: 200, timeoutMs: 3000, useDefaultRpcs: false } });
    s.importWallets(w.hex, false);
    await s.portfolio.scan(56, { discover: true });
    expect(s.portfolio.scanState).toMatchObject({ error: null, warnings: [] });
    expect(s.portfolio.portfolio(56).tokens.find((t) => t.address === token)).toMatchObject({ total: (3n * BNB).toString() });
    expect([...asked].filter((o) => !isAllowed(servers, o))).toEqual([]);
    expect([...asked]).toContain('https://api.binplorer.com');
    await s.close();
  });

  it('opens data that was saved while the web version used BSC Testnet', async () => {
    const s = start({ chains: WEB_CHAINS, askBinance: false, fetchFn: async () => json([]) });
    const batch = (chainId: ChainId): string => {
      const id = s.store.createJob(
        {
          chainId, kind: 'transfer', token: null, destination: newWallet().address, mode: 'max', fixedAmount: null, minBalance: null,
          autoFund: false, autoSweep: false, concurrency: 1, funding: null, warnings: [],
        },
        [{ wallet: newWallet().address, status: 'queued' }],
      );
      s.store.setJobStatus(id, 'running');
      return id;
    };
    batch(97);
    const mainnet = batch(56);
    s.db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('app', ?)").run(JSON.stringify({ ...DEFAULT_SETTINGS, activeChainId: 97 }));
    s.engine.recover();
    await s.engine.reconcile();
    // The old batch cannot be resumed here, so only the Mainnet batch is announced.
    expect(s.state()).toMatchObject({ interruptedJobIds: [mainnet], network: { chainId: 56 } });
    expect(new SettingsStore(s.db, s.networks).activeChainId).toBe(56);
    await s.close();
  });
});
