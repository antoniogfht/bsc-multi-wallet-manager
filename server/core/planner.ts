/** Creates the plan (Preview). Only reads the blockchain and saves a draft; never signs or sends anything. */

import { getAddress, isAddress } from 'viem';
import type { Address, ChainId, FundingSummary, TransferMode } from '../../shared/types.ts';
import { explainChainError, transferData } from './chain.ts';
import type { ChainClient } from './chain.ts';
import { AppError } from './errors.ts';
import {
  allocateFunding,
  fundingAmount,
  gasLimitFor,
  gasPriceRange,
  NATIVE_TRANSFER_GAS,
  planNative,
  planSweep,
  requiredBnb,
  resolveGasPrice,
} from './gas.ts';
import type { ItemPatch, JobStore } from './jobStore.ts';
import { isPublicTestAddress } from './keyImport.ts';
import type { PortfolioService } from './portfolio.ts';
import type { SettingsStore } from './settings.ts';
import { mapLimit } from './sync.ts';

export interface TransferRequest {
  token: string;
  sources: string[];
  destination: string;
  mode: TransferMode;
  /** Smallest unit of the token. */
  fixedAmount: bigint | null;
  minBalance: bigint | null;
  autoFund: boolean;
  autoSweep: boolean;
  concurrency: number;
}

export interface PlannerDeps {
  store: JobStore;
  portfolio: PortfolioService;
  settings: SettingsStore;
  chain: (chainId: ChainId) => ChainClient;
  hasKey: (address: Address) => boolean;
  /** Everyone knows or can guess the private key of this wallet. */
  isPublicKey: (address: Address) => boolean;
}

const MAINNET = 56;
const ZERO = '0x0000000000000000000000000000000000000000';
const DEAD = getAddress('0x000000000000000000000000000000000000dead');

const PUBLIC_KEY_REASON = 'The private key of this wallet is publicly known and cannot be used on BSC Mainnet';
export const PUBLIC_MASTER_REASON = 'The private key of the Master Gas Wallet is publicly known and cannot be used on BSC Mainnet';

function parseAddress(raw: string, what: string): Address {
  const value = raw.trim();
  if (!isAddress(value, { strict: false })) throw new AppError('BAD_ADDRESS', `${what} is not a valid address`);
  // A mixed-case address carries an EIP-55 checksum: a wrong checksum means a typing mistake.
  const body = value.slice(2);
  const mixed = body !== body.toLowerCase() && body !== body.toUpperCase();
  if (mixed && getAddress(value) !== value) {
    throw new AppError('BAD_CHECKSUM', `${what} has a wrong checksum, a character may have been mistyped`);
  }
  return getAddress(value);
}

/** A wallet that delegated through EIP-7702: an unknown contract may take the funded BNB automatically. */
export function delegateOf(code: string): Address | null {
  return /^0xef0100[0-9a-f]{40}$/i.test(code) ? getAddress(`0x${code.slice(8)}`) : null;
}

/** A normal wallet always costs exactly 21,000 gas; a contract or an EIP-7702 wallet needs an estimate. */
export async function nativeTransferGas(
  chain: ChainClient,
  from: Address,
  to: Address,
  toCode: string,
  value: bigint,
  bufferPct: number,
): Promise<bigint> {
  if (toCode === '0x') return NATIVE_TRANSFER_GAS;
  return gasLimitFor(await chain.estimateGas({ from, to, value }), bufferPct);
}

export class Planner {
  readonly #d: PlannerDeps;

  constructor(deps: PlannerDeps) {
    this.#d = deps;
  }

  async planTransfer(chainId: ChainId, req: TransferRequest): Promise<string> {
    const { store, portfolio, settings, hasKey } = this.#d;
    const chain = this.#d.chain(chainId);
    const tokenAddress = parseAddress(req.token, 'The token contract');
    const destination = this.#destination(chainId, req.destination);
    if (destination === tokenAddress) {
      throw new AppError('BAD_DESTINATION', 'The destination is the token contract itself, the assets would be stuck forever');
    }
    const token = portfolio.getToken(chainId, tokenAddress) ?? (await portfolio.addCustomToken(chainId, tokenAddress));

    const sources = this.#sources(req.sources);
    if (req.mode === 'fixed' && (req.fixedAmount === null || req.fixedAmount <= 0n)) {
      throw new AppError('BAD_AMOUNT', 'Enter a token amount greater than 0');
    }
    if (req.mode === 'threshold' && req.minBalance === null) {
      throw new AppError('BAD_AMOUNT', 'Enter the minimum balance');
    }

    const master = settings.masterAddress();
    if (req.autoFund && (!master || !hasKey(master))) {
      throw new AppError(
        'NO_MASTER',
        'Automatic BNB funding is on, but the Master Gas Wallet is not set (or its key is not loaded). Set it up in Gas Manager or turn off automatic funding.',
      );
    }
    if (req.autoSweep && !master) {
      throw new AppError('NO_MASTER', 'Automatic BNB sweep is on, but the Master Gas Wallet is not set up in Gas Manager.');
    }
    if (master && (req.autoFund || req.autoSweep)) this.#assertPrivateMaster(chainId, master);

    const cfg = settings.get().gas;
    const [networkPrice, balances, destinationCode, masterCode] = await Promise.all([
      chain.gasPrice(),
      chain.balances([
        ...sources.flatMap((wallet) => [
          { wallet, token: tokenAddress },
          { wallet, token: null },
        ]),
        ...(master ? [{ wallet: master, token: null }] : []),
      ]),
      chain.code(destination),
      master ? chain.code(master) : Promise.resolve('0x'),
    ]);
    const gasPrice = resolveGasPrice(networkPrice, settings.gasPolicy());
    const sweepGas = req.autoSweep && master ? await this.#nativeGas(chain, master, masterCode) : 0n;
    const masterBalance = master ? (balances.at(-1) ?? null) : null;
    if (master && masterBalance === null) throw new AppError('RPC_UNAVAILABLE', 'Could not read the balance of the Master Gas Wallet', 502);

    const drafts = await mapLimit(sources, 4, async (wallet, i) => {
      const tokenBalance = balances[i * 2] ?? null;
      const bnb = balances[i * 2 + 1] ?? null;
      const item: ItemPatch & { wallet: Address } = {
        wallet,
        status: 'ready',
        token_balance: tokenBalance?.toString() ?? null,
        current_bnb: bnb?.toString() ?? null,
      };
      const reject = (reason: string): { item: typeof item; funding: bigint; fee: bigint; required: bigint } => ({
        item: { ...item, status: 'ineligible', reason },
        funding: 0n,
        fee: 0n,
        required: 0n,
      });

      if (tokenBalance === null || bnb === null) return reject('Could not read the balance from the RPC');
      if (wallet === destination) return reject('The source wallet is the same as the destination');
      if (!hasKey(wallet)) return reject('No private key in memory');
      if (this.#exposed(chainId, wallet)) return reject(PUBLIC_KEY_REASON);
      if (tokenBalance === 0n) return reject(`No ${token.symbol} in this wallet`);
      if (req.mode === 'threshold' && tokenBalance <= (req.minBalance ?? 0n)) {
        return reject('The balance is not above the minimum you set');
      }
      const amount = req.mode === 'fixed' ? (req.fixedAmount as bigint) : tokenBalance;
      item.amount = amount.toString();
      if (amount > tokenBalance) return reject(`Not enough ${token.symbol} for the amount you entered`);

      let estimate: bigint;
      let gasLimit: bigint;
      try {
        estimate = await chain.estimateGas({ from: wallet, to: tokenAddress, data: transferData(destination, amount) });
        gasLimit = gasLimitFor(estimate, cfg.limitBufferPct);
      } catch (err) {
        return reject(explainChainError(err));
      }
      const delegate = delegateOf(await chain.code(wallet));
      if (delegate) {
        item.warning = `This wallet delegates to contract ${delegate} through EIP-7702. If you did not set this up yourself, the private key may be leaked and any BNB sent in could be taken right away.`;
      }

      const isMaster = wallet === master;
      const sweep = isMaster ? 0n : sweepGas;
      const required = requiredBnb({
        transferGasLimit: gasLimit,
        sweepGasLimit: sweep,
        gasPrice,
        safetyBufferPct: cfg.safetyBufferPct,
      });
      const funding = fundingAmount(required, bnb);
      const fee = (estimate + sweep) * gasPrice;
      item.gas_limit = gasLimit.toString();
      item.required_bnb = required.toString();
      item.funding_bnb = funding.toString();
      item.estimated_fee = fee.toString();
      if (funding > 0n && (!req.autoFund || isMaster)) {
        return { ...reject('Not enough BNB for gas, and automatic funding does not apply to this wallet'), required };
      }
      return { item, funding, fee, required };
    });

    const fundFee = NATIVE_TRANSFER_GAS * gasPrice;
    const ready = drafts.flatMap((d, i) => (d.item.status === 'ready' ? [{ id: i, funding: d.funding }] : []));
    const allocation = allocateFunding(ready, masterBalance ?? 0n, settings.masterReserve(), fundFee);
    for (const i of allocation.short) {
      const d = drafts[i];
      if (d) d.item = { ...d.item, status: 'ineligible', reason: 'The Master Gas Wallet does not have enough BNB to fund gas for this wallet' };
    }

    const eligible = drafts.filter((d) => d.item.status === 'ready');
    const estimatedGas = eligible.reduce((s, d) => s + d.fee, 0n) + allocation.totalFundFee;
    const afterFunding =
      masterBalance === null ? null : masterBalance - allocation.totalFunding - allocation.totalFundFee;
    // After the sweep, BNB the source wallets already held also goes to the Master Gas Wallet.
    const recovered = req.autoSweep
      ? eligible
          .filter((d) => d.item.wallet !== master)
          .reduce((s, d) => s + BigInt(d.item.current_bnb ?? '0') + d.funding - d.fee, 0n)
      : 0n;

    const funding: FundingSummary = {
      masterAddress: master,
      masterBalance: masterBalance?.toString() ?? null,
      masterReserve: settings.masterReserve().toString(),
      totalFunding: allocation.totalFunding.toString(),
      totalEstimatedGas: estimatedGas.toString(),
      masterAfterFunding: afterFunding?.toString() ?? null,
      masterAfterSweep: afterFunding === null ? null : (afterFunding + recovered).toString(),
      walletsShortOfMaster: allocation.short.length,
      gasPrice: gasPrice.toString(),
    };

    const warnings: string[] = [];
    if (destinationCode !== '0x' && !delegateOf(destinationCode)) {
      warnings.push('The destination is a smart contract. Continue only if you are sure that contract can withdraw this token.');
    }
    if (!hasKey(destination) && !portfolio.hasWallet(destination) && destination !== master) {
      warnings.push('The destination is not one of the wallets you manage here. Check the whole address carefully.');
    }
    if (token.suspicious) warnings.push('The token name looks like a scam (it contains a link or a reward offer).');

    return store.createJob(
      {
        chainId,
        kind: 'transfer',
        token: { address: token.address, symbol: token.symbol, name: token.name, decimals: token.decimals },
        destination,
        mode: req.mode,
        fixedAmount: req.mode === 'fixed' ? req.fixedAmount : null,
        minBalance: req.mode === 'threshold' ? req.minBalance : null,
        autoFund: req.autoFund,
        autoSweep: req.autoSweep,
        concurrency: req.concurrency,
        funding,
        warnings,
      },
      drafts.map((d) => d.item),
    );
  }

  /**
   * Transfers BNB itself from many wallets to one destination. Each wallet pays its own fee in BNB, so the
   * Master Gas Wallet is not needed: no funding and no sweep.
   */
  async planNativeTransfer(
    chainId: ChainId,
    req: Omit<TransferRequest, 'token' | 'autoFund' | 'autoSweep'>,
  ): Promise<string> {
    const { store, portfolio, settings, hasKey } = this.#d;
    const chain = this.#d.chain(chainId);
    const destination = this.#destination(chainId, req.destination);
    const sources = this.#sources(req.sources);
    if (req.mode === 'fixed' && (req.fixedAmount === null || req.fixedAmount <= 0n)) {
      throw new AppError('BAD_AMOUNT', 'Enter a BNB amount greater than 0');
    }
    if (req.mode === 'threshold' && req.minBalance === null) {
      throw new AppError('BAD_AMOUNT', 'Enter the minimum balance');
    }

    const [networkPrice, balances, destinationCode] = await Promise.all([
      chain.gasPrice(),
      chain.balances(sources.map((wallet) => ({ wallet, token: null }))),
      chain.code(destination),
    ]);
    const range = gasPriceRange(networkPrice, settings.gasPolicy());
    const master = settings.masterAddress();
    let totalFee = 0n;
    const items = await mapLimit(sources, 4, async (wallet, i): Promise<ItemPatch & { wallet: Address }> => {
      const balance = balances[i] ?? null;
      const base = {
        wallet,
        token_balance: balance?.toString() ?? null,
        current_bnb: balance?.toString() ?? null,
        fund_state: 'skipped' as const,
        sweep_state: 'skipped' as const,
      };
      const reject = (reason: string): ItemPatch & { wallet: Address } => ({ ...base, status: 'ineligible', reason });
      if (balance === null) return reject('Could not read the balance from the RPC');
      if (wallet === destination) return reject('The source wallet is the same as the destination');
      if (!hasKey(wallet)) return reject('No private key in memory');
      if (this.#exposed(chainId, wallet)) return reject(PUBLIC_KEY_REASON);
      if (balance === 0n) return reject('No BNB in this wallet');
      if (req.mode === 'threshold' && balance <= (req.minBalance ?? 0n)) {
        return reject('The balance is not above the minimum you set');
      }
      const fixed = req.mode === 'fixed' ? (req.fixedAmount as bigint) : null;
      if (fixed !== null && fixed >= balance) return reject('Not enough BNB for the amount you entered plus the gas fee');
      let gas: bigint;
      try {
        gas = await nativeTransferGas(chain, wallet, destination, destinationCode, fixed ?? balance, settings.get().gas.limitBufferPct);
      } catch (err) {
        return reject(explainChainError(err));
      }
      const plan = planNative(balance, fixed, gas, range);
      if (!plan) {
        return reject(
          fixed === null ? 'The BNB balance does not cover the gas fee' : 'Not enough BNB for the amount you entered plus the gas fee',
        );
      }
      totalFee += plan.fee;
      return {
        ...base,
        status: 'ready',
        amount: plan.value.toString(),
        estimated_fee: plan.fee.toString(),
        gas_limit: gas.toString(),
        ...(wallet === master ? { warning: 'This is the Master Gas Wallet. After this transfer it may have no BNB left to fund gas for other wallets.' } : {}),
      };
    });

    const warnings: string[] = [];
    if (destinationCode !== '0x' && !delegateOf(destinationCode)) {
      warnings.push('The destination is a smart contract. Continue only if you are sure that contract can withdraw BNB.');
    }
    if (!hasKey(destination) && !portfolio.hasWallet(destination) && destination !== master) {
      warnings.push('The destination is not one of the wallets you manage here. Check the whole address carefully.');
    }
    return store.createJob(
      {
        chainId,
        kind: 'transfer',
        token: null,
        destination,
        mode: req.mode,
        fixedAmount: req.mode === 'fixed' ? req.fixedAmount : null,
        minBalance: req.mode === 'threshold' ? req.minBalance : null,
        autoFund: false,
        autoSweep: false,
        concurrency: req.concurrency,
        funding: {
          masterAddress: null,
          masterBalance: null,
          masterReserve: settings.masterReserve().toString(),
          totalFunding: '0',
          totalEstimatedGas: totalFee.toString(),
          masterAfterFunding: null,
          masterAfterSweep: null,
          walletsShortOfMaster: 0,
          gasPrice: range.price.toString(),
        },
        warnings,
      },
      items,
    );
  }

  /** A batch that only sweeps BNB from the source wallets to the Master Gas Wallet. */
  async planSweep(chainId: ChainId, rawSources: string[], concurrency: number): Promise<string> {
    const { store, settings, hasKey } = this.#d;
    const chain = this.#d.chain(chainId);
    const master = settings.masterAddress();
    if (!master) throw new AppError('NO_MASTER', 'The Master Gas Wallet is not set up in Gas Manager');
    this.#assertPrivateMaster(chainId, master);
    const sources = this.#sources(rawSources);
    const [networkPrice, balances, masterCode] = await Promise.all([
      chain.gasPrice(),
      chain.balances([...sources, master].map((wallet) => ({ wallet, token: null }))),
      chain.code(master),
    ]);
    const gasPrice = resolveGasPrice(networkPrice, settings.gasPolicy());
    const gasLimit = await this.#nativeGas(chain, master, masterCode);
    let total = 0n;
    let fees = 0n;
    const items = sources.map((wallet, i): ItemPatch & { wallet: Address } => {
      const balance = balances[i] ?? null;
      const base = {
        wallet,
        current_bnb: balance?.toString() ?? null,
        fund_state: 'skipped' as const,
        transfer_state: 'skipped' as const,
      };
      const reject = (reason: string): ItemPatch & { wallet: Address } => ({ ...base, status: 'ineligible', reason });
      if (balance === null) return reject('Could not read the balance from the RPC');
      if (wallet === master) return reject('This is the Master Gas Wallet');
      if (!hasKey(wallet)) return reject('No private key in memory');
      if (this.#exposed(chainId, wallet)) return reject(PUBLIC_KEY_REASON);
      const plan = planSweep(balance, gasLimit, gasPrice);
      if (plan.value === 0n) return reject('The BNB balance does not cover the sweep fee');
      total += plan.value;
      fees += plan.fee;
      return {
        ...base,
        status: 'ready',
        amount: plan.value.toString(),
        estimated_fee: plan.fee.toString(),
        gas_limit: gasLimit.toString(),
      };
    });
    const masterBalance = balances.at(-1) ?? null;
    return store.createJob(
      {
        chainId,
        kind: 'sweep',
        token: null,
        destination: master,
        mode: 'max',
        fixedAmount: null,
        minBalance: null,
        autoFund: false,
        autoSweep: true,
        concurrency,
        funding: {
          masterAddress: master,
          masterBalance: masterBalance?.toString() ?? null,
          masterReserve: settings.masterReserve().toString(),
          totalFunding: '0',
          totalEstimatedGas: fees.toString(),
          masterAfterFunding: masterBalance?.toString() ?? null,
          masterAfterSweep: masterBalance === null ? null : (masterBalance + total).toString(),
          walletsShortOfMaster: 0,
          gasPrice: gasPrice.toString(),
        },
        warnings: ['All BNB in the selected wallets will be sent to the Master Gas Wallet, including BNB they held before.'],
      },
      items,
    );
  }

  #destination(chainId: ChainId, raw: string): Address {
    const destination = parseAddress(raw, 'The destination wallet');
    if (destination === ZERO || destination === DEAD) {
      throw new AppError('BAD_DESTINATION', 'The destination is a token burn address, the assets would be lost forever');
    }
    if (chainId === MAINNET && (isPublicTestAddress(destination) || this.#exposed(chainId, destination))) {
      throw new AppError('BAD_DESTINATION', 'The private key of the destination wallet is public, so anyone can take the assets as soon as they arrive');
    }
    return destination;
  }

  /** Public test keys may be used on test networks only. */
  #exposed(chainId: ChainId, wallet: Address): boolean {
    return chainId === MAINNET && this.#d.isPublicKey(wallet);
  }

  #assertPrivateMaster(chainId: ChainId, master: Address): void {
    if (this.#exposed(chainId, master)) throw new AppError('PUBLIC_KEY', PUBLIC_MASTER_REASON);
  }

  #sources(raw: string[]): Address[] {
    const out = [...new Set(raw.map((s) => parseAddress(s, 'A source wallet')))];
    if (out.length === 0) throw new AppError('NO_SOURCE', 'Select at least one source wallet');
    const master = this.#d.settings.masterAddress();
    for (const s of out) {
      if (!this.#d.portfolio.hasWallet(s) && s !== master) {
        throw new AppError('UNKNOWN_WALLET', `Wallet ${s} is not in your wallet list`);
      }
    }
    return out;
  }

  /** An EOA always costs exactly 21,000 gas. If the Master Gas Wallet has code (smart wallet / EIP-7702), estimate. */
  async #nativeGas(chain: ChainClient, to: Address, code: string): Promise<bigint> {
    if (code === '0x') return NATIVE_TRANSFER_GAS;
    const estimate = await chain.estimateGas({ from: DEAD, to, value: 0n });
    return gasLimitFor(estimate, this.#d.settings.get().gas.limitBufferPct);
  }
}
