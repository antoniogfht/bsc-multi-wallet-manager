/**
 * Runs the whole flow (fund gas -> transfer tokens -> sweep BNB) with the REAL contracts of BSC Mainnet,
 * on a copy (fork) inside this computer. The app is connected only to that copy, so no transaction reaches
 * the real network, and the wallets used here are random wallets without assets.
 */

import type { Address } from '../shared/types.ts';
import { DEFAULT_SETTINGS } from '../server/core/settings.ts';
import { Services } from '../server/services.ts';
import { newWallet, newWallets, testConfig } from '../test/helpers/rig.ts';
import { BNB, TestChain } from '../test/helpers/testchain.ts';
import { encodeFunctionData, erc20Abi } from 'viem';

const UPSTREAM = process.env['FORK_RPC_URL'] ?? 'https://bsc-dataseed.bnbchain.org';
/** A public Binance hot wallet. On the fork, Anvil allows sending on behalf of any address. */
const WHALE: Address = '0xF977814e90dA44bFA03b6295A0616a897441aceC';
const TOKENS: [symbol: string, address: Address][] = [
  ['USDT', '0x55d398326f99059fF775485246999027B3197955'],
  ['Cake', '0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82'],
];

const assert = (ok: boolean, what: string): void => {
  console.log(`  ${ok ? 'OK  ' : 'FAIL'} ${what}`);
  if (!ok) process.exitCode = 1;
};

const chain = await TestChain.start({ forkUrl: UPSTREAM, chainId: 56 });
const services = new Services(
  { ...testConfig(''), localRpcUrl: null, envRpcUrls: { 56: [chain.url], 97: [] } },
  { dbPath: ':memory:', pollMs: 100 },
);

try {
  services.updateSettings({
    ...DEFAULT_SETTINGS,
    gas: { ...DEFAULT_SETTINGS.gas, priceMultiplierPct: 100 },
    batch: { ...DEFAULT_SETTINGS.batch, confirmations: 1 },
    // Block every path to the public RPCs: only the local fork may be used.
    rpc: { ...DEFAULT_SETTINGS.rpc, useDefaultRpcs: false, timeoutMs: 60_000, requestsPerSecond: 200 },
    discovery: { usePancakeList: false, useIndexers: false },
  });
  await services.probeNetwork();
  const { endpoints } = services.state().networkStatus;
  if (endpoints.length !== 1 || !endpoints[0]?.label.startsWith('127.0.0.1')) {
    throw new Error('The app is connected to an RPC other than the fork, stopping to be safe');
  }

  const master = newWallet();
  await chain.setBalance(master.address, BNB);
  await chain.setBalance(WHALE, 100n * BNB);

  for (const [symbol, token] of TOKENS) {
    console.log(`\n== Real ${symbol} on a BSC Mainnet fork ==`);
    const wallets = newWallets(3);
    const destination = newWallet();
    const amount = 10n * BNB;
    for (const w of wallets) {
      await chain.sendAs(WHALE, token, encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [w.address, amount] }));
    }
    services.importWallets(wallets.map((w) => w.hex).join('\n'), false);
    services.setMaster({ privateKey: master.hex });

    const id = await services.planner.planTransfer(56, {
      token,
      sources: wallets.map((w) => w.address),
      destination: destination.address,
      mode: 'max',
      fixedAmount: null,
      minBalance: null,
      autoFund: true,
      autoSweep: true,
      concurrency: 2,
    });
    const labels = services.portfolio.labels();
    const plan = services.store.fullJob(id, labels);
    assert(plan?.token?.symbol === symbol && plan.token.decimals === 18, `metadata read correctly: ${plan?.token?.symbol}, ${plan?.token?.decimals} decimals`);
    assert(plan?.totals.eligible === 3, `${plan?.totals.eligible}/3 wallets eligible`);
    const before = await chain.balance(master.address);

    services.engine.start(id);
    await services.engine.idle();

    const job = services.store.fullJob(id, labels);
    assert(job?.status === 'completed', `batch status: ${job?.status}`);
    for (const i of job?.items ?? []) {
      const reason = i.transferError ?? i.fundError ?? i.sweepError ?? i.reason;
      if (i.status !== 'completed') console.log(`      ${i.wallet}: ${reason}`);
    }
    assert((await chain.tokenBalance(token, destination.address)) === 3n * amount, 'the destination received every token');
    for (const w of wallets) assert((await chain.balance(w.address)) === 0n, `wallet ${w.address.slice(0, 8)} ends at 0 BNB`);
    const after = await chain.balance(master.address);
    assert(before - after === BigInt(job?.actualGasFee ?? '-1'), `the Master Gas Wallet paid exactly the gas fees: ${Number(before - after) / 1e18} BNB`);
    const gas = job?.items[0]?.txs.find((t) => t.purpose === 'transfer')?.gasUsed;
    console.log(`      real gas of one ${symbol} transfer: ${gas}`);
  }
} finally {
  await services.close();
  await chain.stop();
}
