/** What the public web version may talk to. Used by the worker and, at build time, for the Content-Security-Policy. */

import { buildNetworks } from '../server/core/networks.ts';
import type { ChainId } from '../shared/types.ts';

/** The web version works with BSC Mainnet only. The desktop app also has BSC Testnet. */
export const WEB_CHAINS: readonly ChainId[] = [56];

/**
 * Servers with token lists and prices, per network. The RPC servers come from the network definitions.
 * Binance Web3 is missing on purpose: it needs request headers that it does not allow web pages to send.
 */
const DATA_SOURCES: Partial<Record<ChainId, string[]>> = {
  56: [
    'https://api.binplorer.com',
    'https://tokens.pancakeswap.finance',
    'https://coins.llama.fi',
    'https://api.dexscreener.com',
    'https://deep-index.moralis.io',
    'https://rpc.ankr.com',
    'https://bsc-mainnet.nodereal.io',
  ],
};

export function allowedServers(chains: readonly ChainId[], localRpcUrl: string | null): string[] {
  const networks = buildNetworks(localRpcUrl);
  const urls = chains.flatMap((id) => [...(networks.get(id)?.defaultRpcs ?? []), ...(DATA_SOURCES[id] ?? [])]);
  return [...new Set(urls.map((u) => new URL(u).origin))];
}

/**
 * Content-Security-Policy of the page and of the worker. Even if foreign code got into the page, it could send data
 * only to the servers in this list. 'wasm-unsafe-eval' allows WebAssembly (SQLite), not eval() of JavaScript.
 */
export function contentPolicy(servers: readonly string[]): string {
  return [
    "default-src 'none'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "worker-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    `connect-src 'self' ${servers.join(' ')}`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}
