/** Typed on-chain reads, combined through Multicall3 when possible. */

import { decodeFunctionResult, encodeFunctionData, getAddress, hexToBigInt, hexToString, parseAbi } from 'viem';
import type { Hex } from 'viem';
import type { Address, ChainId, Hash } from '../../shared/types.ts';
import { errorMessage } from './errors.ts';
import { MULTICALL3 } from './networks.ts';
import type { FeeModel } from './networks.ts';
import { INSUFFICIENT_RE, RpcCallError, RpcUnavailableError } from './rpc.ts';
import type { BroadcastResult, RpcPool } from './rpc.ts';
import { mapLimit, sleep } from './sync.ts';

export const erc20Abi = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function transfer(address,uint256) returns (bool)',
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
]);

const multicallAbi = parseAbi([
  'struct Call3 { address target; bool allowFailure; bytes callData; }',
  'struct Result { bool success; bytes returnData; }',
  'function aggregate3(Call3[] calls) payable returns (Result[] returnData)',
  'function getEthBalance(address) view returns (uint256)',
]);

const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const CALLS_PER_BATCH = 250;
/** Stops a malicious token from using up the gas of a whole multicall batch. */
const MULTICALL_GAS = 45_000_000n;

export interface Receipt {
  status: 'success' | 'reverted';
  blockNumber: bigint;
  gasUsed: bigint;
  effectiveGasPrice: bigint;
  /** Charged beyond gas × gas price, on networks that report it. */
  extraFee: bigint;
  logs: { address: string; topics: string[]; data: Hex }[];
}

export interface TokenMetadata {
  address: Address;
  name: string;
  symbol: string;
  decimals: number;
}

export interface BalanceQuery {
  wallet: Address;
  /** null = the network's own coin. */
  token: Address | null;
}

interface RawCall {
  to: Address;
  data: Hex;
}

const hex = (n: bigint): Hex => `0x${n.toString(16)}`;
const balanceOfData = (wallet: Address): Hex =>
  encodeFunctionData({ abi: erc20Abi, functionName: 'balanceOf', args: [wallet] });

export function transferData(to: Address, amount: bigint): Hex {
  return encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, amount] });
}

/** Removes control and bidirectional characters, which scam tokens use to disguise their names. */
export function cleanText(s: string, max: number): string {
  return s
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁩﻿]/g, '')
    .trim()
    .slice(0, max);
}

function decodeText(data: Hex): string {
  if (data === '0x') return '';
  try {
    return decodeFunctionResult({ abi: erc20Abi, functionName: 'name', data });
  } catch {
    // Some old tokens return bytes32 instead of string.
    return data.length === 66 ? hexToString(data, { size: 32 }) : '';
  }
}

function decodeUint(data: Hex | null): bigint | null {
  if (!data || data.length < 66) return null;
  return hexToBigInt(data.slice(0, 66) as Hex);
}

/** A burn address: coins sent there by mistake exist on practically every network. */
const COIN_HOLDER: Address = '0x000000000000000000000000000000000000dEaD';

export class ChainClient {
  readonly pool: RpcPool;
  readonly fees: FeeModel;
  #minBlock = 0n;
  #hasMulticall: boolean | null = null;
  #holderHasCoins = true;

  constructor(pool: RpcPool, fees: FeeModel = 'exact') {
    this.pool = pool;
    this.fees = fees;
  }

  get chainId(): ChainId {
    return this.pool.chainId;
  }

  /** Remembers the newest block seen; later reads must not be older than it. */
  noteBlock(n: bigint): void {
    if (n > this.#minBlock) this.#minBlock = n;
  }

  async blockNumber(): Promise<bigint> {
    return BigInt((await this.pool.request('eth_blockNumber')) as string);
  }

  async gasPrice(): Promise<bigint> {
    return BigInt((await this.pool.request('eth_gasPrice')) as string);
  }

  /**
   * Reads state at a block that is not older than the latest receipt. Public RPCs are usually clusters
   * of nodes a few blocks apart, so reading "latest" right after a transaction can return an old balance.
   */
  async #readFresh<T>(read: (tag: Hex | 'latest') => Promise<T>): Promise<T> {
    if (this.#minBlock === 0n) return read('latest');
    let lastError: unknown;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const head = await this.blockNumber();
        const at = head > this.#minBlock ? head : this.#minBlock;
        return await read(hex(at));
      } catch (err) {
        if (!(err instanceof RpcUnavailableError) || this.pool.aborted) throw err;
        lastError = err;
        await sleep(400 * (attempt + 1));
      }
    }
    throw lastError;
  }

  nativeBalance(address: Address): Promise<bigint> {
    return this.#readFresh(async (tag) => BigInt((await this.pool.request('eth_getBalance', [address, tag])) as string));
  }

  tokenBalance(token: Address, wallet: Address): Promise<bigint> {
    return this.#readFresh(async (tag) => {
      const data = (await this.pool.request('eth_call', [{ to: token, data: balanceOfData(wallet) }, tag])) as Hex;
      const value = decodeUint(data);
      if (value === null) throw new Error('The contract did not return a valid balance');
      return value;
    });
  }

  async hasCode(address: Address): Promise<boolean> {
    return (await this.code(address)) !== '0x';
  }

  async code(address: Address): Promise<Hex> {
    return (await this.pool.request('eth_getCode', [address, 'latest'])) as Hex;
  }

  /** Next nonce as the network sees it, including transactions waiting in the mempool. */
  async nonce(address: Address): Promise<{ latest: number; pending: number }> {
    const [latest, pending] = await Promise.all([
      this.pool.request('eth_getTransactionCount', [address, 'latest']),
      this.pool.request('eth_getTransactionCount', [address, 'pending']),
    ]);
    return { latest: Number(latest), pending: Number(pending) };
  }

  /** No gasPrice is passed, so the node does not require the wallet to hold coins for the estimate. */
  async estimateGas(
    tx: { from: Address; to: Address; value?: bigint; data?: Hex },
    override?: Record<Address, { balance: string }>,
  ): Promise<bigint> {
    const params: Record<string, string> = { from: tx.from, to: tx.to };
    if (tx.value !== undefined) params['value'] = hex(tx.value);
    if (tx.data) params['data'] = tx.data;
    return BigInt((await this.pool.request('eth_estimateGas', override ? [params, 'latest', override] : [params])) as string);
  }

  /**
   * Gas the network needs right now to send coins to a normal wallet. It was 21,000 everywhere for years, but newer
   * rules of Ethereum charge far more when the wallet was never used before, and Arbitrum changes it all the time.
   */
  async plainTransferGas(to: Address): Promise<bigint> {
    // Sending 0 can be cheaper than sending something, so this asks for 1 wei from an address that owns coins.
    const tx = { from: COIN_HOLDER, to, value: 1n };
    if (this.#holderHasCoins) {
      try {
        return await this.estimateGas(tx);
      } catch (err) {
        if (!(err instanceof RpcCallError)) throw err;
        this.#holderHasCoins = false;
      }
    }
    try {
      return await this.estimateGas(tx, { [COIN_HOLDER]: { balance: hex(10n ** 18n) } });
    } catch (err) {
      if (!(err instanceof RpcCallError)) throw err;
      return this.estimateGas({ ...tx, value: 0n });
    }
  }

  /** Simulates the transfer. Old tokens may return `false` instead of reverting, so the return value is checked. */
  async simulateTransfer(token: Address, from: Address, to: Address, amount: bigint): Promise<void> {
    const data = (await this.pool.request('eth_call', [
      { from, to: token, data: transferData(to, amount) },
      'latest',
    ])) as Hex;
    if (data !== '0x' && decodeUint(data) === 0n) throw new Error('The token returned false in a test transfer');
  }

  async receipt(hash: Hash): Promise<Receipt | null> {
    return parseReceipt(await this.pool.request('eth_getTransactionReceipt', [hash]));
  }

  /** Asks every endpoint. Concludes only when at least 2 answer (or the only one configured does). */
  async receiptFromAll(hash: Hash): Promise<{ receipt: Receipt | null; conclusive: boolean }> {
    const { results, failures } = await this.pool.requestAll('eth_getTransactionReceipt', [hash]);
    const found = results.map(parseReceipt).find((r) => r !== null) ?? null;
    return { receipt: found, conclusive: results.length >= Math.min(2, results.length + failures) };
  }

  async isKnownTx(hash: Hash): Promise<boolean> {
    return (await this.pool.request('eth_getTransactionByHash', [hash])) !== null;
  }

  broadcast(raw: Hex): Promise<BroadcastResult> {
    return this.pool.broadcast(raw);
  }

  /** Reads many balances at once. A null element means the read failed (it must not be treated as 0). */
  async balances(queries: BalanceQuery[], onProgress?: (done: number) => void): Promise<(bigint | null)[]> {
    const results = await this.#multicall(
      queries.map((q) =>
        q.token
          ? { to: q.token, data: balanceOfData(q.wallet) }
          : {
              to: MULTICALL3,
              data: encodeFunctionData({ abi: multicallAbi, functionName: 'getEthBalance', args: [q.wallet] }),
            },
      ),
      onProgress,
    );
    const values = results.map(decodeUint);
    // Without Multicall3 on the network getEthBalance does not exist: read the coin directly.
    const missing = queries.flatMap((q, i) => (q.token === null && values[i] === null ? [i] : []));
    await mapLimit(missing, 5, async (i) => {
      try {
        values[i] = await this.nativeBalance((queries[i] as BalanceQuery).wallet);
      } catch {
        values[i] = null;
      }
    });
    return values;
  }

  /** Returns null for an address that is not a valid token. */
  async tokenMetadata(addresses: Address[]): Promise<(TokenMetadata | null)[]> {
    const fields = ['name', 'symbol', 'decimals'] as const;
    const results = await this.#multicall(
      addresses.flatMap((to) =>
        fields.map((functionName) => ({ to, data: encodeFunctionData({ abi: erc20Abi, functionName }) })),
      ),
    );
    return addresses.map((address, i) => {
      const decimals = decodeUint(results[i * 3 + 2] ?? null);
      if (decimals === null || decimals > 77n) return null;
      const name = cleanText(decodeText(results[i * 3] ?? '0x'), 80);
      const symbol = cleanText(decodeText(results[i * 3 + 1] ?? '0x'), 32);
      return {
        address: getAddress(address),
        name: name || 'Unnamed',
        symbol: symbol || '???',
        decimals: Number(decimals),
      };
    });
  }

  async #multicall(calls: RawCall[], onProgress?: (done: number) => void): Promise<(Hex | null)[]> {
    this.#hasMulticall ??= await this.hasCode(MULTICALL3);
    const chunks: RawCall[][] = [];
    for (let i = 0; i < calls.length; i += CALLS_PER_BATCH) chunks.push(calls.slice(i, i + CALLS_PER_BATCH));
    let done = 0;
    const out = await mapLimit(chunks, 4, async (chunk) => {
      const r = this.#hasMulticall ? await this.#aggregate(chunk) : await this.#individually(chunk);
      done += chunk.length;
      onProgress?.(done);
      return r;
    });
    return out.flat();
  }

  /** One malicious token can break a whole batch: split it in halves to isolate that token. */
  async #aggregate(calls: RawCall[]): Promise<(Hex | null)[]> {
    try {
      const raw = await this.#readFresh((tag) =>
        this.pool.request('eth_call', [
          {
            to: MULTICALL3,
            gas: hex(MULTICALL_GAS),
            data: encodeFunctionData({
              abi: multicallAbi,
              functionName: 'aggregate3',
              args: [calls.map((c) => ({ target: c.to, allowFailure: true, callData: c.data }))],
            }),
          },
          tag,
        ]),
      );
      const decoded = decodeFunctionResult({ abi: multicallAbi, functionName: 'aggregate3', data: raw as Hex });
      return decoded.map((r) => (r.success ? r.returnData : null));
    } catch (err) {
      if (err instanceof RpcUnavailableError) throw err;
      if (calls.length === 1) return [null];
      const mid = Math.ceil(calls.length / 2);
      const left = await this.#aggregate(calls.slice(0, mid));
      const right = await this.#aggregate(calls.slice(mid));
      return [...left, ...right];
    }
  }

  async #individually(calls: RawCall[]): Promise<(Hex | null)[]> {
    return mapLimit(calls, 5, async (c) => {
      try {
        return (await this.#readFresh((tag) => this.pool.request('eth_call', [{ to: c.to, data: c.data }, tag]))) as Hex;
      } catch (err) {
        if (err instanceof RpcUnavailableError) throw err;
        return null;
      }
    });
  }
}

function parseReceipt(raw: unknown): Receipt | null {
  if (raw === null || typeof raw !== 'object') return null;
  const r = raw as {
    status: string;
    blockNumber: string;
    gasUsed: string;
    effectiveGasPrice?: string;
    l1Fee?: string;
    operatorFeeScalar?: string;
    operatorFeeConstant?: string;
    daFootprintGasScalar?: string;
    logs?: { address: string; topics: string[]; data: Hex }[];
  };
  if (!r.blockNumber) return null;
  const gasUsed = BigInt(r.gasUsed);
  // The operator fee of the OP Stack changed its unit in the same upgrade that added daFootprintGasScalar.
  const perGas = gasUsed * BigInt(r.operatorFeeScalar ?? '0x0');
  const operatorFee = (r.daFootprintGasScalar ? perGas * 100n : perGas / 1_000_000n) + BigInt(r.operatorFeeConstant ?? '0x0');
  return {
    status: BigInt(r.status) === 1n ? 'success' : 'reverted',
    blockNumber: BigInt(r.blockNumber),
    gasUsed,
    effectiveGasPrice: BigInt(r.effectiveGasPrice ?? '0x0'),
    extraFee: BigInt(r.l1Fee ?? '0x0') + operatorFee,
    logs: r.logs ?? [],
  };
}

/** Total received by `to` according to the Transfer logs; differs from `amount` for fee-on-transfer tokens. */
export function receivedFromLogs(receipt: Receipt, token: Address, from: Address, to: Address): bigint {
  const topic = (a: string): string => `0x${a.slice(2).toLowerCase().padStart(64, '0')}`;
  let total = 0n;
  for (const l of receipt.logs) {
    if (
      l.address.toLowerCase() === token.toLowerCase() &&
      l.topics.length === 3 &&
      l.topics[0]?.toLowerCase() === TRANSFER_TOPIC &&
      l.topics[1]?.toLowerCase() === topic(from) &&
      l.topics[2]?.toLowerCase() === topic(to)
    ) {
      total += decodeUint(l.data) ?? 0n;
    }
  }
  return total;
}

/** Turns a node error into a readable sentence, keeping the revert reason if there is one. */
export function explainChainError(err: unknown, coin: string): string {
  const raw = errorMessage(err);
  if (err instanceof RpcCallError && err.data?.startsWith('0x08c379a0')) {
    try {
      const reason = decodeFunctionResult({
        abi: parseAbi(['function f() returns (string)']),
        functionName: 'f',
        data: `0x${err.data.slice(10)}`,
      });
      return `The contract refused: ${cleanText(reason, 160)}`;
    } catch {
      // The revert data is not a standard Error(string): use the original message below.
    }
  }
  if (INSUFFICIENT_RE.test(raw)) return `The wallet does not have enough ${coin} for gas`;
  if (/revert/i.test(raw)) return `The contract refused the transaction: ${cleanText(raw, 200)}`;
  return cleanText(raw, 240);
}
