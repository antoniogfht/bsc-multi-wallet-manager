/**
 * Writes server/core/known-networks.json: names, coins, public RPCs and explorers of public EVM networks, taken from
 * viem (MIT). Run it after updating viem: node scripts/known-networks.ts
 */

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as chains from 'viem/chains';
import type { Chain } from 'viem';
import { ROOT_DIR } from '../server/config.ts';
import type { KnownNetwork } from '../shared/types.ts';

const isHttps = (url: string | undefined): url is string => url !== undefined && URL.canParse(url) && url.startsWith('https://');

const byId = new Map<number, KnownNetwork>();
for (const c of Object.values(chains) as Partial<Chain>[]) {
  if (typeof c !== 'object' || !c.id || !c.name || !c.nativeCurrency) continue;
  // Some old test networks used the ID of a network that is live today.
  if (byId.has(c.id) && (c.testnet || !byId.get(c.id)?.isTest)) continue;
  // Fees on Tempo are not paid in a coin of the network.
  if (c.name.startsWith('Tempo')) continue;
  const rpcUrl = c.rpcUrls?.default.http[0];
  const explorer = c.blockExplorers?.default.url.replace(/\/+$/, '');
  // The app counts coins with 18 decimals, like every normal EVM network.
  if (c.nativeCurrency.decimals !== 18 || !isHttps(rpcUrl)) continue;
  byId.set(c.id, {
    chainId: c.id,
    name: c.name,
    nativeSymbol: c.nativeCurrency.symbol,
    rpcUrl,
    explorer: isHttps(explorer) ? explorer : null,
    isTest: c.testnet === true || /testnet|sepolia|devnet|goerli|holesky/i.test(c.name),
  });
}
const list = [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, 'en'));
writeFileSync(join(ROOT_DIR, 'server', 'core', 'known-networks.json'), `[\n${list.map((n) => JSON.stringify(n)).join(',\n')}\n]\n`);
console.log(`${list.length} networks`);
