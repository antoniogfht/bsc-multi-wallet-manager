/** Networks added by the user, and the catalogue that helps to find them. */

import { z } from 'zod';
import type { ChainId, KnownNetwork } from '../../shared/types.ts';
import known from './known-networks.json' with { type: 'json' };
import { cleanText } from './chain.ts';
import { AppError, errorMessage } from './errors.ts';
import type { NetworkDef } from './networks.ts';
import { redact } from './logger.ts';
import { formatUnits, maxBig } from './units.ts';

const KNOWN: readonly KnownNetwork[] = known;
const MAX_RESULTS = 30;

export const knownNetwork = (chainId: ChainId): KnownNetwork | null => KNOWN.find((n) => n.chainId === chainId) ?? null;

/** Search by name, coin or chain ID. Names that start with the text come first. */
export function searchKnown(query: string): KnownNetwork[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const rank = (n: KnownNetwork): number => {
    const name = n.name.toLowerCase();
    if (String(n.chainId) === q || name === q) return 0;
    if (name.startsWith(q)) return n.isTest ? 2 : 1;
    if (n.nativeSymbol.toLowerCase() === q) return n.isTest ? 4 : 3;
    return name.includes(q) ? (n.isTest ? 6 : 5) : -1;
  };
  return KNOWN.map((n) => ({ n, r: rank(n) }))
    .filter(({ r }) => r >= 0)
    .sort((a, b) => a.r - b.r)
    .slice(0, MAX_RESULTS)
    .map(({ n }) => n);
}

const savedSchema = z.array(
  z.object({
    chainId: z.number().int().positive(),
    name: z.string(),
    nativeSymbol: z.string(),
    explorer: z.string().nullable(),
    isTest: z.boolean(),
    fees: z.enum(['exact', 'op', 'scroll', 'estimate']),
    /** Only addresses without a key in them. The others are kept with the secrets. */
    rpcs: z.array(z.string()),
    maxGasPriceGwei: z.string(),
  }),
);
export type SavedNetwork = z.infer<typeof savedSchema>[number];

export function parseSaved(json: string | null): SavedNetwork[] {
  const parsed = json ? savedSchema.safeParse(JSON.parse(json)) : null;
  return parsed?.success ? parsed.data : [];
}

export function toDefinition(n: SavedNetwork): NetworkDef {
  return {
    chainId: n.chainId,
    name: n.name,
    nativeSymbol: n.nativeSymbol,
    explorer: n.explorer,
    isTest: n.isTest,
    custom: true,
    fees: n.fees,
    defaultRpcs: n.rpcs,
    defaultTokens: [],
    defaults: {
      gas: { priceMultiplierPct: 120, minGasPriceGwei: '0.000000001', maxGasPriceGwei: n.maxGasPriceGwei, masterReserveBnb: '0.001' },
      batch: { confirmations: 3, receiptTimeoutSec: 180 },
    },
    sources: {},
  };
}

export interface NetworkDetails {
  name: string;
  nativeSymbol: string;
  explorer: string | null;
  isTest: boolean;
}

/** Checks what the user typed. The text is shown in the whole app, so nothing unusual may get through. */
export function checkedDetails(input: NetworkDetails): NetworkDetails {
  const name = cleanText(input.name, 40);
  if (!name) throw new AppError('BAD_NETWORK', 'Enter a name for the network');
  const nativeSymbol = input.nativeSymbol.trim();
  if (!/^[A-Za-z][A-Za-z0-9.\-]{0,11}$/.test(nativeSymbol)) {
    throw new AppError('BAD_NETWORK', 'The coin symbol must have 1 to 12 letters or digits, for example ETH');
  }
  const raw = input.explorer?.trim() ?? '';
  let explorer: string | null = null;
  if (raw) {
    if (!URL.canParse(raw) || new URL(raw).protocol !== 'https:') throw new AppError('BAD_NETWORK', 'The block explorer must be an https:// address');
    explorer = (new URL(raw).origin + new URL(raw).pathname).replace(/\/+$/, '');
  }
  return { name, nativeSymbol, explorer, isTest: input.isTest };
}

/** Highest gas price the app accepts on a new network: 20 times today's price, and at least 1 gwei. */
export function priceCeiling(gasPrice: bigint): string {
  const gwei = 10n ** 9n;
  const ceiling = maxBig(gasPrice * 20n, gwei);
  return formatUnits(ceiling < 999_999n * gwei ? ceiling : 999_999n * gwei, 9);
}

/** An address with a query or a long random-looking part may contain an API key, so it is kept with the secrets. */
export function mayHoldKey(url: string): boolean {
  const { search, pathname, hostname } = new URL(url);
  return search !== '' || [...pathname.split('/'), ...hostname.split('.')].some((part) => part.length >= 20);
}

/** Asks an unknown RPC which network it serves. */
export async function readChainId(url: string, timeoutMs: number): Promise<ChainId> {
  let id: number;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'error',
    });
    const body = (await res.json()) as { result?: unknown };
    id = typeof body.result === 'string' ? Number(body.result) : NaN;
  } catch (err) {
    throw new AppError('RPC_UNAVAILABLE', `Could not connect to this RPC: ${redact(errorMessage(err)).slice(0, 160)}`, 502);
  }
  if (!Number.isSafeInteger(id) || id <= 0) throw new AppError('BAD_RPC_URL', 'This address did not answer like the RPC of an EVM network');
  return id;
}
