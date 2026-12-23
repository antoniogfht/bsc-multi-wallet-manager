/** Fees some networks charge on top of gas used × gas price, and how to recognise such a network. */

import { decodeFunctionResult, encodeFunctionData, getAddress, keccak256, parseAbi, serializeTransaction, toHex, zeroAddress } from 'viem';
import type { Hex } from 'viem';
import type { Address, ChainId } from '../../shared/types.ts';
import type { ChainClient } from './chain.ts';
import { AppError } from './errors.ts';
import { addPercent, NATIVE_TRANSFER_GAS } from './gas.ts';
import type { FeeModel } from './networks.ts';
import { RpcCallError } from './rpc.ts';

const oracleAbi = parseAbi([
  'function getL1Fee(bytes) view returns (uint256)',
  'function getOperatorFee(uint256) view returns (uint256)',
]);

/** Contracts that predict the layer 1 fee of a transaction. */
export const FEE_ORACLES: Record<'op' | 'scroll', Address> = {
  op: '0x420000000000000000000000000000000000000F',
  scroll: '0x5300000000000000000000000000000000000002',
};
/** Exists only on Arbitrum chains. */
const ARB_SYS: Address = '0x0000000000000000000000000000000000000064';

/**
 * The layer 1 price can move between the prediction and the block. On real transactions the contracts predicted between
 * 96% and 141% of the fee, and that price rises at most 12.5% per layer 1 block.
 */
const L1_MARGIN_PCT = 30;

/** Networks whose fee contract is known to predict far too little: funding would be short and transfers would fail. */
const UNPREDICTABLE: ReadonlySet<ChainId> = new Set([5000, 5001, 5003]);

export interface TxShape {
  to: Address;
  value: bigint;
  data: Hex;
  gas: bigint;
}

/** Bytes that do not compress, like a real signature: the fee depends on the compressed size. */
const SIGNATURE = { r: keccak256('0x01'), s: keccak256('0x02'), v: 27n };

const sampleTx = (chainId: ChainId, tx: TxShape): Hex =>
  serializeTransaction({ type: 'legacy', chainId, nonce: 60_000, gasPrice: 1_234_567_890n, ...tx }, SIGNATURE);

async function ask(chain: ChainClient, oracle: Address, name: 'getL1Fee' | 'getOperatorFee', arg: Hex | bigint): Promise<bigint | null> {
  const data = encodeFunctionData({ abi: oracleAbi, functionName: name, args: [arg] } as Parameters<typeof encodeFunctionData>[0]);
  try {
    const out = (await chain.pool.request('eth_call', [{ to: oracle, data }, 'latest'])) as Hex;
    return out.length < 66 ? null : decodeFunctionResult({ abi: oracleAbi, functionName: name, data: out });
  } catch (err) {
    // The function does not exist there. A connection problem is thrown instead: "unknown" must not become "no fee".
    if (err instanceof RpcCallError) return null;
    throw err;
  }
}

/** What the network takes from the sender beyond gas × gas price, with a margin. 0 on most networks. */
export async function extraFee(chain: ChainClient, tx: TxShape): Promise<bigint> {
  if (chain.fees !== 'op' && chain.fees !== 'scroll') return 0n;
  const oracle = FEE_ORACLES[chain.fees];
  const [l1, operator] = await Promise.all([
    ask(chain, oracle, 'getL1Fee', sampleTx(chain.chainId, tx)),
    chain.fees === 'op' ? ask(chain, oracle, 'getOperatorFee', tx.gas) : Promise.resolve(0n),
  ]);
  if (l1 === null) throw new AppError('NO_FEE_DATA', 'The network did not report its layer 1 fee, try again later', 502);
  return addPercent(l1, L1_MARGIN_PCT) + (operator ?? 0n);
}

/** Finds out how an unknown network charges transactions. */
export async function detectFeeModel(chain: ChainClient): Promise<FeeModel> {
  const unsupported = (): AppError =>
    new AppError('UNSUPPORTED_FEES', 'This network calculates its fees in a way the app cannot predict, so it is not supported');
  if (UNPREDICTABLE.has(chain.chainId)) throw unsupported();
  const to = getAddress(toHex(keccak256('0x03')).slice(0, 42));
  const sample = sampleTx(chain.chainId, { to, value: 1n, data: '0x', gas: NATIVE_TRANSFER_GAS });
  const [arbitrum, op, scroll, gas] = await Promise.all([
    chain.hasCode(ARB_SYS),
    ask(chain, FEE_ORACLES.op, 'getL1Fee', sample),
    ask(chain, FEE_ORACLES.scroll, 'getL1Fee', sample),
    // To an address in use: a wallet that was never used can cost more, which the app asks about for each transfer.
    chain.plainTransferGas(zeroAddress).catch((err: unknown) => {
      // A network that refuses to estimate even this (such as ZKsync) does not follow the usual rules of Ethereum.
      throw err instanceof RpcCallError ? unsupported() : err;
    }),
  ]);
  if (arbitrum) return 'estimate';
  if (gas !== NATIVE_TRANSFER_GAS) return 'estimate';
  return op !== null ? 'op' : scroll !== null ? 'scroll' : 'exact';
}
