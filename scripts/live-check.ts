/**
 * READ-ONLY check against the real networks: public RPCs, how fees are charged, default tokens, balances, token lists
 * and prices. No private key, no signing, no transactions. It uses a public exchange wallet so there are balances to read.
 *
 * Usage: node scripts/live-check.ts [chain ID...]
 */

import { detectFeeModel } from '../server/core/fees.ts';
import { buildNetworks } from '../server/core/networks.ts';
import { mapLimit } from '../server/core/sync.ts';
import { Services } from '../server/services.ts';
import type { Address, ChainId } from '../shared/types.ts';
import { testConfig } from '../test/helpers/rig.ts';

/** A public Binance hot wallet, labelled on the block explorers. */
const PUBLIC_WALLET: Address = '0xF977814e90dA44bFA03b6295A0616a897441aceC';
const AT_ONCE = 5;
const asked = process.argv.slice(2).map(Number);
const chains = asked.length > 0 ? asked : [...buildNetworks(null).keys()];

async function checkNetwork(chainId: ChainId): Promise<string[]> {
  const services = new Services({ ...testConfig(''), localRpcUrl: null }, { dbPath: ':memory:' });
  const lines: string[] = [];
  const check = (ok: boolean, what: string): void => {
    lines.push(`  ${ok ? 'OK  ' : 'FAIL'} ${what}`);
    if (!ok) process.exitCode = 1;
  };
  try {
    services.selectNetwork(chainId);
    await services.probeNetwork();
    const { networkStatus, network } = services.state();
    lines.push(`\n== ${network.name} (${chainId}) ==`);
    // One public RPC that is down is not a failure as long as another one answers.
    for (const e of networkStatus.endpoints) {
      lines.push(`  ${e.healthy ? 'OK  ' : 'DOWN'} ${e.label}  ${e.latencyMs ?? '-'} ms  block ${e.blockNumber ?? '-'}  ${e.error ?? ''}`);
    }
    check(networkStatus.connected, 'connected');

    const chain = services.chain(chainId);
    const fees = await detectFeeModel(chain);
    check(fees === chain.fees, `fees: ${chain.fees}${fees === chain.fees ? '' : `, but the network looks like ${fees}`}`);
    const { minWei, maxWei } = services.settings.gasPolicy(chainId);
    const price = await chain.gasPrice();
    check(price * 2n < maxWei, `gas price ${Number(price) / 1e9} gwei, limits ${Number(minWei) / 1e9} to ${Number(maxWei) / 1e9}`);

    services.portfolio.addWallets([{ address: PUBLIC_WALLET, label: 'Public wallet for the check' }]);
    const started = Date.now();
    await services.portfolio.scan(chainId, { discover: true });
    const { error, warnings } = services.portfolio.scanState;
    const tokens = services.portfolio.listTokens(chainId);
    check(!error, `scan finished in ${((Date.now() - started) / 1000).toFixed(1)} s, ${tokens.length} tokens ${error ?? ''}`);
    for (const w of warnings) lines.push(`       Warning: ${w}`);
    for (const address of services.network(chainId).defaultTokens) {
      const t = tokens.find((x) => x.address === address);
      check(t !== undefined, `${address}  ${t?.symbol ?? 'MISSING'}  decimals=${t?.decimals ?? ''}  price=${t?.priceUsd ?? '-'}`);
    }
    const p = services.portfolio.portfolio(chainId);
    const held = p.tokens.filter((t) => t.holders.length > 0);
    lines.push(`       The wallet holds ${held.length} tokens, ${held.filter((t) => t.priceUsd).length} with a price, ${network.nativeSymbol}=$${p.nativePriceUsd ?? '-'}`);
  } catch (err) {
    check(false, `stopped: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    await services.close();
  }
  return lines;
}

await mapLimit(chains, AT_ONCE, async (id) => console.log((await checkNetwork(id)).join('\n')));
process.exit();
