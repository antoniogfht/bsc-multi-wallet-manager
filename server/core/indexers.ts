/**
 * Finds the tokens held by a wallet through third-party indexers.
 *
 * A normal RPC cannot list "which tokens does this wallet hold", so an indexer is needed. The app takes
 * ONLY contract addresses from it; balances, names and decimals are always read again on-chain.
 * Data sent: public wallet addresses. Private keys never leave this process.
 */

import { getAddress, isAddress } from 'viem';
import type { Address, ChainId, IndexerName } from '../../shared/types.ts';
import type { NetworkDef, NetworkSources } from './networks.ts';
import type { QuotaWindow } from './sync.ts';

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface Indexer {
  name: IndexerName;
  title: string;
  supports(network: NetworkDef): boolean;
  /** The source cuts its list at this size: a wallet that reaches it may have tokens we have not seen. */
  maxTokens?: number;
  /** Rate limits of the provider, when they are lower than the app's normal pace. */
  requestsPerSecond?: number;
  /** Throws errors whose message does NOT contain the API key. */
  discover(wallet: Address, network: NetworkDef, apiKey: string, fetchFn: FetchLike): Promise<Address[]>;
}

/** The provider refused because of too many calls. Kept separate to know when to wait and try again. */
export class SourceLimitError extends Error {}

const MAX_PAGES = 25;
const TIMEOUT_MS = 20_000;

async function readJson(title: string, res: Response): Promise<unknown> {
  if (res.status === 401 || res.status === 403) throw new Error(`${title}: the API key is invalid or has no permission`);
  if (res.status === 429) throw new SourceLimitError(`${title}: rate limit exceeded`);
  if (!res.ok) throw new Error(`${title}: HTTP ${res.status}`);
  return res.json();
}

function collect(out: Set<Address>, value: unknown): void {
  if (typeof value === 'string' && isAddress(value, { strict: false })) out.add(getAddress(value));
}

function withoutNative(out: Set<Address>): Address[] {
  out.delete('0x0000000000000000000000000000000000000000');
  out.delete(getAddress('0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'));
  return [...out];
}

const moralis: Indexer = {
  name: 'moralis',
  title: 'Moralis',
  supports: ({ sources }) => sources.moralis !== undefined,
  async discover(wallet, { sources }, apiKey, fetchFn) {
    const out = new Set<Address>();
    let cursor = '';
    for (let page = 0; page < MAX_PAGES; page++) {
      const url = new URL(`https://deep-index.moralis.io/api/v2.2/wallets/${wallet}/tokens`);
      url.searchParams.set('chain', sources.moralis ?? '');
      url.searchParams.set('exclude_native', 'true');
      url.searchParams.set('exclude_spam', 'false');
      if (cursor) url.searchParams.set('cursor', cursor);
      const res = await fetchFn(url.toString(), {
        headers: { 'X-API-Key': apiKey, accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const body = (await readJson('Moralis', res)) as {
        cursor?: string | null;
        result?: { token_address?: string; native_token?: boolean }[];
      };
      for (const t of body.result ?? []) if (!t.native_token) collect(out, t.token_address);
      if (!body.cursor) return withoutNative(out);
      cursor = body.cursor;
    }
    return withoutNative(out);
  },
};

async function jsonRpc(
  title: string,
  url: string,
  method: string,
  params: unknown,
  fetchFn: FetchLike,
): Promise<unknown> {
  const res = await fetchFn(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = (await readJson(title, res)) as { result?: unknown; error?: { message?: string } };
  if (body.error) throw new Error(`${title}: ${String(body.error.message ?? 'unknown error').slice(0, 160)}`);
  return body.result;
}

const ankr: Indexer = {
  name: 'ankr',
  title: 'Ankr',
  supports: ({ sources }) => sources.ankr !== undefined,
  async discover(wallet, { sources }, apiKey, fetchFn) {
    const out = new Set<Address>();
    let pageToken = '';
    for (let page = 0; page < MAX_PAGES; page++) {
      const result = (await jsonRpc(
        'Ankr',
        `https://rpc.ankr.com/multichain/${encodeURIComponent(apiKey)}`,
        'ankr_getAccountBalance',
        {
          blockchain: sources.ankr,
          walletAddress: wallet,
          // Ankr's default is true, which would miss every token that is not on CoinGecko.
          onlyWhitelisted: false,
          ...(pageToken ? { pageToken } : {}),
        },
        fetchFn,
      )) as { assets?: { contractAddress?: string }[]; nextPageToken?: string } | undefined;
      for (const a of result?.assets ?? []) collect(out, a.contractAddress);
      if (!result?.nextPageToken) return withoutNative(out);
      pageToken = result.nextPageToken;
    }
    return withoutNative(out);
  },
};

const nodereal: Indexer = {
  name: 'nodereal',
  title: 'NodeReal MegaNode',
  supports: ({ sources }) => sources.nodereal === true,
  async discover(wallet, _network, apiKey, fetchFn) {
    const out = new Set<Address>();
    const pageSize = 100;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const result = (await jsonRpc(
        'NodeReal',
        `https://bsc-mainnet.nodereal.io/v1/${encodeURIComponent(apiKey)}`,
        'nr_getTokenHoldings',
        [wallet, `0x${page.toString(16)}`, `0x${pageSize.toString(16)}`],
        fetchFn,
      )) as { totalCount?: string; details?: { tokenAddress?: string }[] } | undefined;
      const details = result?.details ?? [];
      for (const d of details) collect(out, d.tokenAddress);
      if (details.length === 0 || page * pageSize >= Number(result?.totalCount ?? 0)) break;
    }
    return withoutNative(out);
  },
};

/**
 * Ethplorer, and its twin Binplorer for BNB Chain, return every token of a wallet, including tokens without a price,
 * like the token list of a block explorer. The list is cut at `maxTokens`, keeping the most valuable tokens.
 */
async function listExplorer(
  { title, host }: NonNullable<NetworkSources['open']>,
  wallet: Address,
  apiKey: string,
  fetchFn: FetchLike,
): Promise<Address[]> {
  const url = new URL(`https://${host}/getAddressInfo/${wallet}`);
  url.searchParams.set('apiKey', apiKey);
  const res = await fetchFn(url.toString(), { signal: AbortSignal.timeout(TIMEOUT_MS) });
  const body = (await readJson(title, res)) as {
    tokens?: { tokenInfo?: { address?: string } }[];
    error?: { message?: string };
  };
  if (body.error) throw new Error(`${title}: ${String(body.error.message ?? 'unknown error').slice(0, 160)}`);
  const out = new Set<Address>();
  for (const t of body.tokens ?? []) collect(out, t.tokenInfo?.address);
  return withoutNative(out);
}

/** One key works for both sites. */
const binplorer: Indexer = {
  name: 'binplorer',
  title: 'Binplorer',
  supports: ({ sources }) => sources.open !== undefined,
  maxTokens: 1000,
  requestsPerSecond: 8,
  discover: (wallet, { sources }, apiKey, fetchFn) =>
    sources.open ? listExplorer(sources.open, wallet, apiKey, fetchFn) : Promise.resolve([]),
};

export const INDEXERS: readonly Indexer[] = [moralis, ankr, nodereal, binplorer];

/** Public sources that need no sign-up. */
export interface OpenSource {
  title: string;
  maxTokens?: number;
  discover(wallet: Address, fetchFn: FetchLike): Promise<Address[]>;
}

/**
 * Uses the public key "freekey" that Ethplorer publishes for everyone. Limits according to their documentation:
 * 2 calls/second, 20/minute, 100/hour, 1,000/day, 3,000/week and at most 100 tokens per wallet.
 */
export const openExplorer = (site: NonNullable<NetworkSources['open']>): OpenSource => ({
  title: site.title,
  maxTokens: 100,
  discover: (wallet, fetchFn) => listExplorer(site, wallet, 'freekey', fetchFn),
});

/** Shared by both sites. A small margin on every window, so network delays cannot push the app over the limit. */
export const OPEN_EXPLORER_QUOTA: readonly QuotaWindow[] = [
  { limit: 1, ms: 600 },
  { limit: 20, ms: 61_000 },
  { limit: 100, ms: 3_610_000 },
  { limit: 1000, ms: 24 * 3_610_000 },
  { limit: 3000, ms: 7 * 24 * 3_610_000 },
];

/**
 * Public wallet API of Binance Web3, asked for BNB Smart Chain only: fast and without a token limit, but it lists only tokens that
 * Binance has a price for. It therefore complements Binplorer and cannot replace it.
 */
export const openBinance: OpenSource = {
  title: 'Binance Web3',
  async discover(wallet, fetchFn) {
    const out = new Set<Address>();
    let offset = 0;
    for (let page = 0; page < MAX_PAGES; page++) {
      const url = new URL(
        'https://web3.binance.com/bapi/defi/v3/public/wallet-direct/buw/wallet/address/pnl/active-position-list/ai',
      );
      url.searchParams.set('address', wallet);
      url.searchParams.set('chainId', '56');
      url.searchParams.set('offset', String(offset));
      const res = await fetchFn(url.toString(), {
        headers: { clienttype: 'web', clientversion: '1.2.0', accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const body = (await readJson('Binance Web3', res)) as {
        code?: string;
        data?: { list?: { contractAddress?: string }[] | null } | null;
      };
      if (body.code === '100004') throw new SourceLimitError('Binance Web3: rate limit exceeded');
      if (body.code !== '000000') throw new Error(`Binance Web3: error code ${String(body.code).slice(0, 20)}`);
      const list = body.data?.list ?? [];
      const before = out.size;
      for (const t of list) collect(out, t.contractAddress);
      offset += list.length;
      // The API currently returns the whole list at once and ignores offset. Keep asking when the list is long,
      // in case they start paging; stop when there are no new tokens.
      if (list.length < 100 || out.size === before) break;
    }
    return withoutNative(out);
  },
};

/**
 * A public token list, used as candidates for balanceOf when there is no API key.
 * This request contains no wallet address.
 */
export async function fetchTokenList(
  { title, url }: NonNullable<NetworkSources['list']>,
  chainId: ChainId,
  fetchFn: FetchLike,
): Promise<Address[]> {
  const res = await fetchFn(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  const body = (await readJson(title, res)) as {
    tokens?: { chainId?: number; address?: string }[];
  };
  const out = new Set<Address>();
  for (const t of body.tokens ?? []) if (t.chainId === chainId) collect(out, t.address);
  return withoutNative(out);
}
