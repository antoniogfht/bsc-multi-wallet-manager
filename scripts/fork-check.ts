/**
 * Runs the whole flow (fund gas -> transfer tokens -> sweep) with the REAL contracts of every built-in network, each on
 * a copy (fork) inside this computer. The app is connected only to that copy, so no transaction reaches a real network,
 * and the wallets used here are random wallets without assets.
 *
 * Usage: node scripts/fork-check.ts [chain ID...]
 */

import { MAIN_CHAINS } from '../server/core/networks.ts';
import { mapLimit } from '../server/core/sync.ts';
import { Services } from '../server/services.ts';
import type { ChainId } from '../shared/types.ts';
import { newWallet, newWallets, testConfig } from '../test/helpers/rig.ts';
import { BNB, FaultyRpc, TestChain } from '../test/helpers/testchain.ts';

const AT_ONCE = 4;
const SCROLL_MARGIN = BNB / 100_000n;
const asked = process.argv.slice(2).map(Number);
const chains = asked.length > 0 ? asked : MAIN_CHAINS;

async function checkNetwork(chainId: ChainId): Promise<string[]> {
  const lines: string[] = [];
  const assert = (ok: boolean, what: string): void => {
    lines.push(`  ${ok ? 'OK  ' : 'FAIL'} ${what}`);
    if (!ok) process.exitCode = 1;
  };
  const started = Date.now();
  const definition = new Services({ ...testConfig(''), localRpcUrl: null }, { dbPath: ':memory:' });
  const network = definition.network(chainId);
  await definition.close();
  lines.push(`\n== ${network.name} (${chainId}), fees: ${network.fees} ==`);

  const upstream = process.env['FORK_RPC_URL'] ?? (network.defaultRpcs[0] as string);
  const ask = async (method: string): Promise<string> => {
    const res = await fetch(upstream, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: [] }) });
    return ((await res.json()) as { result: string }).result;
  };
  const realPrice = await ask('eth_gasPrice');
  const chain = await TestChain.start({ forkUrl: upstream, chainId, ...(chainId === 42220 ? { rules: 'celo' } : network.fees === 'op' ? { rules: 'optimism' } : {}) });
  // Anvil suggests a price of its own, so the price of the real network is put in its place.
  const proxy = await FaultyRpc.start(chain.url);
  proxy.intercept = ({ method }) => (method === 'eth_gasPrice' ? { result: realPrice } : 'pass');
  const services = new Services({ ...testConfig(''), localRpcUrl: null, envRpcUrls: { [chainId]: [proxy.url] } }, { dbPath: ':memory:', pollMs: 100 });
  try {
    services.selectNetwork(chainId);
    const settings = services.settings.get();
    services.updateSettings({
      ...settings,
      batch: { ...settings.batch, confirmations: 1 },
      // Block every path to the public RPCs: only the local fork may be used.
      rpc: { ...settings.rpc, useDefaultRpcs: false, timeoutMs: 60_000, requestsPerSecond: 200 },
      discovery: { usePancakeList: false, useIndexers: false },
    });
    await services.probeNetwork();
    const { endpoints } = services.state().networkStatus;
    if (endpoints.length !== 1 || !endpoints[0]?.label.startsWith('127.0.0.1')) {
      throw new Error('The app is connected to an RPC other than the fork, stopping to be safe');
    }

    const master = newWallet();
    await chain.setBalance(master.address, 1000n * BNB);
    services.setMaster({ privateKey: master.hex });
    for (const token of network.defaultTokens.slice(0, 2)) {
      const wallets = newWallets(3);
      const destination = newWallet();
      const { symbol, decimals } = await services.portfolio.addCustomToken(chainId, token);
      const amount = 10n * 10n ** BigInt(decimals);
      for (const w of wallets) await chain.rpc('anvil_dealERC20', [w.address, token, `0x${amount.toString(16)}`]);
      // Real OP Stack networks estimate gas for empty wallets too. The simulation wants the layer 1 fee first.
      if (network.fees === 'op') for (const w of wallets) await chain.setBalance(w.address, 10n ** 11n);
      services.importWallets(wallets.map((w) => w.hex).join('\n'), false);
      const id = await services.planner.planTransfer(chainId, {
        token, sources: wallets.map((w) => w.address), destination: destination.address, mode: 'max', fixedAmount: null, minBalance: null, autoFund: true, autoSweep: true, concurrency: 2,
      });
      const plan = services.store.fullJob(id, new Map());
      assert(plan?.totals.eligible === 3, `${symbol} (${decimals} decimals): ${plan?.totals.eligible}/3 wallets eligible ${plan?.items.find((i) => i.reason)?.reason ?? ''}`);
      const all = [master.address, ...wallets.map((w) => w.address)];
      const total = async (): Promise<bigint> => (await Promise.all(all.map((a) => chain.balance(a)))).reduce((a, b) => a + b, 0n);
      const before = await total();
      services.engine.start(id);
      await services.engine.idle();

      const job = services.store.fullJob(id, new Map());
      assert(job?.status === 'completed', `batch status: ${job?.status}`);
      for (const i of job?.items ?? []) {
        if (i.status !== 'completed') lines.push(`      ${i.wallet}: ${i.transferError ?? i.fundError ?? i.sweepError ?? i.reason}`);
      }
      assert((await chain.tokenBalance(token, destination.address)) === 3n * amount, `the destination received every ${symbol}`);
      const left = await Promise.all(wallets.map((w) => chain.balance(w.address)));
      const paid = before - (await total());
      const recorded = BigInt(job?.actualGasFee ?? '-1');
      const coins = (n: bigint): string => `${Number(n) / 1e18} ${network.nativeSymbol}`;
      if (network.fees === 'exact') assert(left.every((b) => b === 0n), 'every source wallet ends at 0');
      // The simulation does not charge the layer 1 fee of Scroll, so what is kept back for it stays in the wallets.
      else if (network.fees === 'scroll') assert(left.every((b) => b <= SCROLL_MARGIN), `the source wallets keep what was meant for layer 1: ${coins(left[0] ?? 0n)} each`);
      else assert(left.every((b) => b * 3n < paid * 2n), `the source wallets keep only a small margin: ${coins(left[0] ?? 0n)} each`);
      // The simulation charges the layer 1 fee but leaves it out of its receipts, unlike the real network.
      assert(network.fees === 'op' ? paid >= recorded : paid === recorded, `fees paid: ${coins(paid)}, recorded by the app: ${coins(recorded)}`);
      const gas = job?.items[0]?.txs.find((t) => t.purpose === 'transfer')?.gasUsed;
      lines.push(`      gas of one ${symbol} transfer: ${gas}`);
    }
  } catch (err) {
    assert(false, `stopped: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    await services.close();
    await proxy.stop();
    await chain.stop();
  }
  lines.push(`      ${((Date.now() - started) / 1000).toFixed(0)} s`);
  return lines;
}

await mapLimit([...chains], AT_ONCE, async (id) => console.log((await checkNetwork(id)).join('\n')));
