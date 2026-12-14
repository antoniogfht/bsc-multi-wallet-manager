/**
 * READ-ONLY check against the real BSC: public RPCs, default tokens, balances, the PancakeSwap list and prices.
 * No private key, no signing, no transactions. It uses a public exchange wallet so there are balances to read.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Services } from '../server/services.ts';
import type { Address, ChainId } from '../shared/types.ts';
import { testConfig } from '../test/helpers/rig.ts';

/** A public Binance hot wallet, labelled on BscScan. */
const PUBLIC_WALLET: Address = '0xF977814e90dA44bFA03b6295A0616a897441aceC';

const dir = mkdtempSync(join(tmpdir(), 'bmw-live-'));
const services = new Services({ ...testConfig(''), localRpcUrl: null }, { dbPath: join(dir, 'app.db') });
let failed = false;

try {
  for (const chainId of [56, 97] as ChainId[]) {
    services.updateSettings({ ...services.settings.get(), activeChainId: chainId });
    await services.probeNetwork();
    const { networkStatus, network } = services.state();
    console.log(`\n== ${network.name} ==`);
    for (const e of networkStatus.endpoints) {
      console.log(`  ${e.healthy ? 'OK  ' : 'FAIL'} ${e.label}  ${e.latencyMs ?? '-'} ms  block ${e.blockNumber ?? '-'}  ${e.error ?? ''}`);
    }
    if (!networkStatus.connected) failed = true;

    if (services.portfolio.walletAddresses().length === 0) {
      services.portfolio.addWallets([{ address: PUBLIC_WALLET, label: 'Public wallet for the check' }]);
    }
    const started = Date.now();
    await services.portfolio.scan(chainId, { discover: true });
    const { error, warnings } = services.portfolio.scanState;
    const expected = services.network(chainId).defaultTokens;
    const tokens = services.portfolio.listTokens(chainId);
    console.log(`  Scan finished in ${((Date.now() - started) / 1000).toFixed(1)} s, ${tokens.length} tokens`);
    for (const w of warnings) console.log(`  Warning: ${w}`);
    if (error) {
      console.log(`  FAIL: ${error}`);
      failed = true;
    }
    for (const address of expected) {
      const t = tokens.find((x) => x.address === address);
      console.log(`  ${t ? 'OK     ' : 'MISSING'} ${address}  ${t?.symbol ?? ''}  decimals=${t?.decimals ?? ''}  price=${t?.priceUsd ?? '-'}`);
      if (!t) failed = true;
    }
    const p = services.portfolio.portfolio(chainId);
    const held = p.tokens.filter((t) => t.holders.length > 0);
    console.log(`  The wallet holds ${held.length} tokens, ${held.filter((t) => t.priceUsd).length} with a price, BNB=$${p.nativePriceUsd ?? '-'}`);
  }
} finally {
  await services.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
process.exit(failed ? 1 : 0);
