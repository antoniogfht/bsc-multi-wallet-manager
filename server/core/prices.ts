/**
 * Token prices in USD. Only TOKEN CONTRACT addresses are sent to the price APIs, never wallet addresses.
 * Prices are for display only and take no part in any transaction calculation.
 */

import { getAddress, isAddress } from 'viem';
import type { Address } from '../../shared/types.ts';
import type { FetchLike } from './indexers.ts';
import type { NetworkSources } from './networks.ts';
import { priceToDecimalString } from './units.ts';

export interface PriceQuote {
  usd: string;
  source: 'DefiLlama' | 'DexScreener';
}

export interface PriceResult {
  native: PriceQuote | null;
  tokens: Map<Address, PriceQuote>;
  warnings: string[];
}

const TIMEOUT_MS = 15_000;
const LLAMA_BATCH = 80;
const DEX_BATCH = 30;
/** Spam tokens often create a pool worth a few dollars to get a huge "price". Ignore prices from thin pools. */
const MIN_LIQUIDITY_USD = 5_000;
const MIN_LLAMA_CONFIDENCE = 0.8;

const chunk = <T>(items: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

async function getJson(url: string, fetchFn: FetchLike): Promise<unknown> {
  const res = await fetchFn(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function fetchPrices(
  tokens: Address[],
  names: NonNullable<NetworkSources['prices']>,
  fetchFn: FetchLike,
): Promise<PriceResult> {
  const coinId = `coingecko:${names.coin}`;
  const out: PriceResult = { native: null, tokens: new Map(), warnings: [] };

  const batches = chunk(tokens, LLAMA_BATCH);
  if (batches.length === 0) batches.push([]);
  for (const batch of batches) {
    try {
      const ids = [coinId, ...batch.map((a) => `${names.llama}:${a}`)].join(',');
      const body = (await getJson(`https://coins.llama.fi/prices/current/${ids}`, fetchFn)) as {
        coins?: Record<string, { price?: number; confidence?: number }>;
      };
      for (const [id, coin] of Object.entries(body.coins ?? {})) {
        const usd = typeof coin.price === 'number' && coin.price > 0 ? priceToDecimalString(coin.price) : null;
        if (!usd) continue;
        const address = id.startsWith(`${names.llama}:`) ? id.slice(names.llama.length + 1) : null;
        if (id === coinId) out.native = { usd, source: 'DefiLlama' };
        else if (address && isAddress(address, { strict: false }) && (coin.confidence ?? 0) >= MIN_LLAMA_CONFIDENCE) {
          out.tokens.set(getAddress(address), { usd, source: 'DefiLlama' });
        }
      }
    } catch (err) {
      out.warnings.push(`Could not get prices from DefiLlama (${err instanceof Error ? err.message : 'error'})`);
      break;
    }
  }

  const missing = tokens.filter((t) => !out.tokens.has(t));
  for (const batch of chunk(missing, DEX_BATCH)) {
    try {
      const pairs = (await getJson(
        `https://api.dexscreener.com/tokens/v1/${names.dex}/${batch.join(',')}`,
        fetchFn,
      )) as { baseToken?: { address?: string }; priceUsd?: string; liquidity?: { usd?: number } }[];
      const best = new Map<Address, { usd: string; liquidity: number }>();
      for (const p of Array.isArray(pairs) ? pairs : []) {
        const raw = p.baseToken?.address;
        const liquidity = p.liquidity?.usd ?? 0;
        const usd = p.priceUsd ? priceToDecimalString(p.priceUsd) : null;
        if (!raw || !usd || liquidity < MIN_LIQUIDITY_USD || !isAddress(raw, { strict: false })) continue;
        const address = getAddress(raw);
        if (liquidity > (best.get(address)?.liquidity ?? 0)) best.set(address, { usd, liquidity });
      }
      for (const [address, b] of best) {
        if (batch.includes(address)) out.tokens.set(address, { usd: b.usd, source: 'DexScreener' });
      }
    } catch (err) {
      out.warnings.push(`Could not get prices from DexScreener (${err instanceof Error ? err.message : 'error'})`);
      break;
    }
  }
  return out;
}
