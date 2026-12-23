/**
 * Batch execution engine.
 *
 * Rules that prevent duplicate transactions:
 *  1. Sign -> save the signed transaction to SQLite -> only then broadcast. A power cut at any point
 *     still leaves the hash and the nonce to check against the network.
 *  2. For each address, only one flow at a time may take a nonce and sign.
 *  3. No response does NOT mean failure. A timeout keeps the "pending" status.
 *  4. Before a step is repeated, every unfinished transaction of the wallet needs an on-chain conclusion.
 */

import type { Hex } from 'viem';
import type { Address, ChainId, ItemStatus, NetworkInfo, TxPurpose } from '../../shared/types.ts';
import { explainChainError, receivedFromLogs, transferData } from './chain.ts';
import type { ChainClient, Receipt } from './chain.ts';
import { AppError, errorMessage, StopSignal } from './errors.ts';
import { extraFee } from './fees.ts';
import {
  affordableGasPrice,
  fundingAmount,
  gasLimitFor,
  gasPriceRange,
  planNative,
  planSweep,
  requiredBnb,
} from './gas.ts';
import type { GasPriceRange } from './gas.ts';
import type { ItemPatch, ItemRecord, JobRecord, JobStore, TxRecord } from './jobStore.ts';
import { log } from './logger.ts';
import { maxGas, nativeTransferGas } from './planner.ts';
import type { PortfolioService } from './portfolio.ts';
import type { SettingsStore } from './settings.ts';
import { signLegacyTx } from './signer.ts';
import { KeyedMutex, mapLimit, repeat, sleep } from './sync.ts';
import { formatBnb } from './units.ts';
import type { Vault } from './vault.ts';

const DRAFT_MAX_AGE_MS = 15 * 60_000;
const MAX_FUND_ROUNDS = 2;
const MAX_SWEEP_ROUNDS = 2;
const DROP_CHECKS = 3;

/** The transaction was broadcast but has no receipt within the waiting time. This is not a failure. */
class StillPending extends Error {}

/** Error of one step, already saved on the item. */
class StepFailed extends Error {}

/** The user must see at once whether the token has left, especially before clicking Retry. */
function cancelReason(item: ItemRecord, coin: string): string {
  if (item.transfer_state === 'success') return `The token was transferred. Cancelled before ${coin} was swept back to the Master Gas Wallet.`;
  if (item.fund_state === 'success') return `The token was not transferred. This wallet received ${coin} from the Master Gas Wallet. Use Sweep ${coin} if you will not run it again.`;
  return 'Cancelled by you';
}

interface SendParams {
  job: JobRecord;
  item: ItemRecord;
  purpose: TxPurpose;
  from: Address;
  to: Address;
  /** The real recipient to show: for token transfers, `to` is the contract. */
  recipient: Address;
  value: bigint;
  data: Hex;
  gas: bigint;
  gasPrice: bigint;
  amount: bigint;
  precheck?: () => Promise<void>;
}

interface ActiveRun {
  jobId: string;
  stop: 'cancel' | 'pause' | null;
  done: Promise<void>;
}

export interface EngineDeps {
  store: JobStore;
  vault: Vault;
  settings: SettingsStore;
  portfolio: PortfolioService;
  chain: (chainId: ChainId) => ChainClient;
  network: (chainId: ChainId) => Pick<NetworkInfo, 'nativeSymbol'>;
  /** Shortens waiting times in tests. */
  pollMs?: number;
}

export class Engine {
  readonly #d: EngineDeps;
  readonly #mutex = new KeyedMutex();
  readonly #pollMs: number;
  readonly #dropChecks = new Map<number, number>();
  #active: ActiveRun | null = null;
  #watcher: NodeJS.Timeout | null = null;
  #watching = false;

  constructor(deps: EngineDeps) {
    this.#d = deps;
    this.#pollMs = deps.pollMs ?? 700;
  }

  get activeJobId(): string | null {
    return this.#active?.jobId ?? null;
  }

  // ---------- Control ----------

  /** Starts a draft that the user has confirmed. */
  start(jobId: string): void {
    const job = this.#requireJob(jobId);
    if (job.status !== 'draft') throw new AppError('BAD_STATE', 'This batch has already been run', 409);
    if (Date.now() - job.createdAt > DRAFT_MAX_AGE_MS) {
      throw new AppError('DRAFT_EXPIRED', 'The preview is more than 15 minutes old. Create it again to get fresh numbers.', 409);
    }
    const ready = this.#d.store.items(jobId).filter((i) => i.status === 'ready');
    if (ready.length === 0) throw new AppError('NOTHING_TO_DO', 'No wallet is eligible');
    this.#assertCanRun(job);
    for (const i of ready) this.#d.store.patchItem(i.id, { status: 'queued' });
    this.#run(job);
  }

  /** Resumes a batch that was interrupted (app closed, wallets locked) or has transactions without a conclusion. */
  resume(jobId: string): void {
    const job = this.#requireJob(jobId);
    if (job.status !== 'interrupted' && job.status !== 'partial') {
      throw new AppError('BAD_STATE', 'This batch cannot be resumed in its current state', 409);
    }
    const items = this.#d.store.items(jobId).filter((i) => ['queued', 'processing', 'pending'].includes(i.status));
    if (items.length === 0) throw new AppError('NOTHING_TO_DO', 'No wallets left to process');
    this.#assertCanRun(job);
    for (const i of items) this.#d.store.patchItem(i.id, { status: 'queued' });
    this.#run(job);
  }

  /** Runs the failed wallets again. Steps that already succeeded are kept and not repeated. */
  retry(jobId: string, itemIds: number[] | null, acknowledgeReview: boolean): void {
    const job = this.#requireJob(jobId);
    if (job.status === 'draft' || job.status === 'running') {
      throw new AppError('BAD_STATE', 'You can retry only after the batch has stopped', 409);
    }
    const items = this.#d.store
      .items(jobId)
      .filter((i) => (itemIds === null ? true : itemIds.includes(i.id)))
      .filter((i) => ['failed', 'cancelled', 'pending', 'queued', 'review'].includes(i.status));
    const review = items.filter((i) => i.status === 'review');
    if (review.length > 0 && !acknowledgeReview) {
      if (itemIds !== null || review.length === items.length) {
        throw new AppError(
          'REVIEW_REQUIRED',
          'Some transactions have an unknown result. Check the wallets on a block explorer and confirm before sending again.',
          409,
        );
      }
    }
    const runnable = items.filter((i) => i.status !== 'review' || acknowledgeReview);
    if (runnable.length === 0) throw new AppError('NOTHING_TO_DO', 'No wallets need a retry');
    this.#assertCanRun(job);
    for (const i of runnable) {
      this.#d.store.patchItem(i.id, {
        status: 'queued',
        reason: null,
        fund_error: null,
        transfer_error: null,
        sweep_error: null,
        ...(i.fund_state === 'success' ? {} : { fund_state: job.kind === 'sweep' ? 'skipped' : 'pending' }),
        ...(i.transfer_state === 'success' || job.kind === 'sweep' ? {} : { transfer_state: 'pending' }),
        ...(i.sweep_state === 'success' ? {} : { sweep_state: 'pending' }),
      });
    }
    this.#run(job);
  }

  /**
   * Stops a batch. A transaction that was broadcast cannot be taken back: the engine waits for its
   * result and stops before the next step.
   */
  async cancel(jobId: string): Promise<void> {
    if (this.#active?.jobId === jobId) {
      this.#active.stop = 'cancel';
      return;
    }
    const job = this.#requireJob(jobId);
    if (job.status === 'draft') {
      this.#d.store.deleteDraft(jobId);
      return;
    }
    if (job.status !== 'interrupted') throw new AppError('BAD_STATE', 'This batch has already finished', 409);
    // A signed transaction may have reached a node right before the app closed: ask the network, never guess.
    const chain = this.#d.chain(job.chainId);
    for (const { id } of this.#d.store.items(jobId)) {
      for (const tx of this.#d.store.unresolvedTxs({ itemId: id })) {
        if (tx.status !== 'signed') continue;
        if (await this.#reachedNetwork(chain, tx)) continue;
        this.#d.store.setTxStatus(tx.id, 'rejected', { error: 'Cancelled before broadcast' });
      }
    }
    if (this.#active?.jobId === jobId) throw new AppError('JOB_RUNNING', 'Another batch is running', 409);
    for (const i of this.#d.store.items(jobId)) {
      if (['queued', 'processing'].includes(i.status)) {
        this.#d.store.patchItem(i.id, { status: 'cancelled', reason: cancelReason(i, this.#coin(job)) });
      }
    }
    this.#d.store.setJobStatus(jobId, 'cancelled');
  }

  /** Pauses at once without waiting for receipts. Used when wallets are locked or the app closes. */
  async pause(): Promise<void> {
    const run = this.#active;
    if (!run) return;
    run.stop = 'pause';
    await run.done;
  }

  /** Waits for the current batch to end (used in tests). */
  async idle(): Promise<void> {
    await this.#active?.done;
  }

  /** Called once at startup: an unfinished batch becomes "interrupted" and is NOT resumed automatically. */
  recover(): void {
    const { store } = this.#d;
    for (const id of store.jobIdsByStatus('running')) {
      for (const i of store.items(id)) {
        if (i.status === 'processing') store.patchItem(i.id, { status: 'queued' });
      }
      this.#conclude(id);
      log.warn(`Batch ${id} was interrupted during the previous run, checking it on-chain`);
    }
    store.purgeOldDrafts(24 * 3600_000);
  }

  startWatcher(intervalMs = 10_000): void {
    this.#watcher ??= repeat(() => {
      void this.reconcile().catch((err: unknown) => log.warn(`Checking transactions failed: ${errorMessage(err)}`));
    }, intervalMs);
  }

  stopWatcher(): void {
    if (this.#watcher) clearInterval(this.#watcher);
    this.#watcher = null;
  }

  async watcherIdle(): Promise<void> {
    while (this.#watching) await sleep(20);
  }

  /** Checks transactions without a conclusion against the blockchain. Needs no private key. */
  async reconcile(): Promise<void> {
    if (this.#watching) return;
    this.#watching = true;
    try {
      const outstanding = this.#d.store.unresolvedTxs().filter((t) => t.job_id !== this.#active?.jobId);
      await mapLimit(outstanding, 3, async (tx) => {
        try {
          const chain = this.#d.chain(tx.chain_id);
          // "signed" transactions are only checked, never broadcast here: the user has to click Resume.
          const resolved = await this.#checkOnce(chain, tx, tx.status === 'pending');
          if (resolved && tx.item_id !== null) this.#settleIdleItem(tx.item_id);
        } catch (err) {
          log.debug(`Could not check a transaction yet: ${errorMessage(err)}`);
        }
      });
    } finally {
      this.#watching = false;
    }
  }

  /** Updates the overall state of a wallet after a late transaction got its result outside a batch run. */
  #settleIdleItem(itemId: number): void {
    const { store } = this.#d;
    const item = store.item(itemId);
    const job = store.job(item.job_id);
    if (!job || this.#active?.jobId === job.id || item.status === 'completed') return;
    if (item.transfer_state === 'unknown') {
      store.patchItem(itemId, { status: 'review', reason: 'Transaction result unknown, please check it yourself' });
    } else if (store.unresolvedTxs({ itemId }).length === 0 && item.status === 'pending') {
      store.patchItem(itemId, {
        status: 'queued',
        reason: 'The transaction now has a result. Click Resume to finish the remaining steps.',
      });
      if (job.status === 'partial' || job.status === 'cancelled') store.setJobStatus(job.id, 'interrupted');
    }
  }

  // ---------- Run loop ----------

  #requireJob(id: string): JobRecord {
    const job = this.#d.store.job(id);
    if (!job) throw new AppError('NOT_FOUND', 'Batch not found', 404);
    return job;
  }

  #assertCanRun(job: JobRecord): void {
    const { vault, settings } = this.#d;
    if (this.#active) throw new AppError('JOB_RUNNING', 'Another batch is running', 409);
    if (vault.locked) throw new AppError('VAULT_LOCKED', 'Unlock the vault first', 423);
    // The user sees only the selected network, so nothing may move on another one.
    if (job.chainId !== settings.get().activeChainId) {
      throw new AppError('WRONG_NETWORK', 'This batch was created for a different network than the one selected', 409);
    }
    const master = settings.masterAddress();
    if ((job.autoFund || job.autoSweep) && job.funding?.masterAddress !== master) {
      throw new AppError('MASTER_CHANGED', 'The Master Gas Wallet has changed since this batch was created. Create a new batch.', 409);
    }
    if (job.autoFund && (!master || !vault.has(master))) {
      throw new AppError('KEY_MISSING', 'The private key of the Master Gas Wallet is not loaded', 423);
    }
  }

  #run(job: JobRecord): void {
    const run: ActiveRun = { jobId: job.id, stop: null, done: Promise.resolve() };
    this.#active = run;
    this.#d.store.setJobStatus(job.id, 'running');
    run.done = this.#loop(job, run)
      .catch((err: unknown) => {
        log.error(`The batch stopped because of an error: ${errorMessage(err)}`);
        this.#d.store.setJobStatus(job.id, 'interrupted');
      })
      .finally(() => {
        this.#active = null;
      });
  }

  async #loop(job: JobRecord, run: ActiveRun): Promise<void> {
    const { store, portfolio } = this.#d;
    const queue = store.items(job.id).filter((i) => i.status === 'queued');
    await mapLimit(queue, job.concurrency, async (i) => {
      if (run.stop === 'cancel') store.patchItem(i.id, { status: 'cancelled', reason: cancelReason(i, this.#coin(job)) });
      if (run.stop) return;
      await this.#processItem(job, i.id, run);
    });

    const master = this.#d.settings.masterAddress();
    for (const w of new Set([job.destination, ...(master ? [master] : [])])) {
      if (run.stop === 'pause' || (!portfolio.hasWallet(w) && w !== master)) continue;
      await portfolio.refreshPair(job.chainId, w, job.token?.address ?? null).catch(() => undefined);
    }
    this.#conclude(job.id);
  }

  /** Derives the batch status from the wallet statuses once nothing is running. */
  #conclude(jobId: string): void {
    const statuses = new Set(this.#d.store.items(jobId).map((i) => i.status));
    const has = (...s: ItemStatus[]): boolean => s.some((x) => statuses.has(x));
    this.#d.store.setJobStatus(
      jobId,
      has('queued', 'processing') ? 'interrupted' : has('cancelled') ? 'cancelled' : has('failed', 'pending', 'review') ? 'partial' : 'completed',
    );
  }

  async #processItem(job: JobRecord, itemId: number, run: ActiveRun): Promise<void> {
    const { store, portfolio } = this.#d;
    const chain = this.#d.chain(job.chainId);
    const patch = (p: ItemPatch): void => store.patchItem(itemId, p);
    const wallet = store.item(itemId).wallet;
    patch({ status: 'processing', reason: null });
    try {
      await this.#settleOutstanding(chain, store.item(itemId), run);

      const settled = store.item(itemId);
      if (settled.transfer_state === 'unknown') {
        patch({ status: 'review', reason: `Result of the ${job.token ? 'token' : this.#coin(job)} transfer is unknown, please check it yourself` });
        return;
      }
      // An unfinished transaction turned out to have failed on-chain: report it, never send a new one unasked.
      if (settled.transfer_state === 'failed') {
        throw new StepFailed(settled.transfer_error ?? 'The earlier transfer failed');
      }
      if (job.kind === 'transfer' && store.item(itemId).transfer_state !== 'success') {
        const moved = job.token
          ? await this.#transferPhase(job, chain, store.item(itemId), run)
          : await this.#nativeTransferPhase(job, chain, store.item(itemId), run);
        const fundedEarlier = store.item(itemId).fund_state === 'success';
        if (!moved && !fundedEarlier) {
          patch({ status: 'skipped', sweep_state: 'skipped' });
          return;
        }
      }
      if (job.autoSweep && wallet !== this.#d.settings.masterAddress()) {
        await this.#sweepPhase(job, chain, store.item(itemId), run);
      } else {
        patch({ sweep_state: 'skipped' });
      }
      const after = store.item(itemId);
      const nothingMoved = after.transfer_state === 'skipped' && after.sweep_state === 'skipped';
      patch({ status: nothingMoved ? 'skipped' : 'completed' });
    } catch (err) {
      await this.#handleItemError(job, chain, itemId, run, err);
    } finally {
      if (run.stop !== 'pause') {
        await portfolio.refreshPair(job.chainId, wallet, job.token?.address ?? null).catch(() => undefined);
      }
    }
  }

  async #handleItemError(
    job: JobRecord,
    chain: ChainClient,
    itemId: number,
    run: ActiveRun,
    err: unknown,
  ): Promise<void> {
    const { store, settings } = this.#d;
    const item = store.item(itemId);
    // The network was cut or the keys were wiped because the user locked the wallets: a pause, not a failure.
    if (run.stop === 'pause' && !(err instanceof StepFailed)) err = new StopSignal('pause');
    if (err instanceof StopSignal) {
      const undo = (s: ItemRecord['fund_state']): ItemRecord['fund_state'] => (s === 'running' ? 'pending' : s);
      store.patchItem(itemId, {
        status: err.kind === 'cancel' ? 'cancelled' : 'queued',
        reason: err.kind === 'cancel' ? cancelReason(item, this.#coin(job)) : 'Paused, can be resumed',
        fund_state: undo(item.fund_state),
        transfer_state: undo(item.transfer_state),
        sweep_state: undo(item.sweep_state),
      });
      return;
    }
    if (err instanceof StillPending) {
      store.patchItem(itemId, { status: 'pending', reason: err.message });
      return;
    }
    const message = err instanceof StepFailed ? err.message : explainChainError(err, this.#coin(job));
    const patch: ItemPatch = { status: 'failed', reason: message };
    const transferDone = item.transfer_state === 'success';
    if (job.kind === 'sweep' || transferDone) {
      Object.assign(patch, { sweep_state: 'failed', sweep_error: message });
    } else if (item.fund_state === 'running' || item.fund_state === 'failed') {
      Object.assign(patch, {
        fund_state: 'failed',
        fund_error: message,
        transfer_state: 'skipped',
        sweep_state: 'skipped',
      });
    } else {
      patch.sweep_state = 'skipped';
      if (item.fund_state === 'pending') patch.fund_state = 'skipped';
      if (item.transfer_state === 'unknown') patch.status = 'review';
      else Object.assign(patch, { transfer_state: 'failed', transfer_error: message });
    }
    store.patchItem(itemId, patch);

    const canRecover =
      job.kind === 'transfer' &&
      job.autoSweep &&
      !transferDone &&
      patch.status === 'failed' &&
      item.fund_state === 'success' &&
      item.wallet !== settings.masterAddress();
    if (!canRecover) return;
    if (!settings.get(job.chainId).gas.sweepOnFailure) {
      store.patchItem(itemId, { sweep_note: `The funded ${this.#coin(job)} stays in the wallet for a retry` });
      return;
    }
    try {
      await this.#sweepPhase(job, chain, store.item(itemId), run);
    } catch (sweepError) {
      store.patchItem(itemId, { sweep_state: 'failed', sweep_error: explainChainError(sweepError, this.#coin(job)) });
    }
  }

  /** Every unfinished transaction of the item and of the wallet needs a conclusion before a new one is signed. */
  async #settleOutstanding(chain: ChainClient, item: ItemRecord, run: ActiveRun): Promise<void> {
    const { store } = this.#d;
    // A transaction once marked rejected or replaced may have entered the network through another node.
    for (const tx of store.abandonedTransfers(item.id)) await this.#reachedNetwork(chain, tx);
    const outstanding = new Map<number, TxRecord>();
    for (const t of store.unresolvedTxs({ itemId: item.id })) outstanding.set(t.id, t);
    for (const t of store.unresolvedTxs({ chainId: chain.chainId, from: item.wallet })) outstanding.set(t.id, t);
    for (const tx of outstanding.values()) {
      if (tx.status === 'signed') {
        await this.#mutex.run(this.#lockKey(chain, tx.from_addr), () => this.#flushSigned(chain, tx.from_addr));
      }
      await this.#waitFinal(chain, tx, run);
    }
  }

  /**
   * Did this transaction reach the network? Records the result right away if there is one. Throws when too
   * few nodes answer: treating "unknown" as "not sent" would transfer the money twice.
   */
  async #reachedNetwork(chain: ChainClient, tx: TxRecord): Promise<boolean> {
    const { receipt, conclusive } = await chain.receiptFromAll(tx.hash);
    if (receipt) {
      this.#applyReceipt(chain, tx, receipt);
      return true;
    }
    if (await chain.isKnownTx(tx.hash)) {
      this.#d.store.setTxStatus(tx.id, 'pending');
      return true;
    }
    if (!conclusive) {
      throw new AppError('TX_UNCERTAIN', 'The app could not check whether the previous transaction reached the network. Try again when the RPC is stable.', 503);
    }
    return false;
  }

  // ---------- Steps 1 + 2: fund gas and transfer tokens ----------

  /** Returns false when there is nothing to transfer (not an error). */
  async #transferPhase(job: JobRecord, chain: ChainClient, item: ItemRecord, run: ActiveRun): Promise<boolean> {
    const { store, settings } = this.#d;
    const token = job.token;
    if (!token) throw new Error('The token transfer batch is missing its token details');
    const { wallet, id } = item;
    const master = settings.masterAddress();
    const isMaster = wallet === master;
    const cfg = settings.get(job.chainId).gas;
    const coin = this.#coin(job);

    const resolveAmount = async (): Promise<bigint | string> => {
      const balance = await chain.tokenBalance(token.address, wallet);
      store.patchItem(id, { token_balance: balance.toString() });
      if (balance === 0n) return `No ${token.symbol} in this wallet`;
      if (job.mode === 'threshold' && balance <= (job.minBalance ?? 0n)) return 'The balance is not above the minimum';
      const amount = job.mode === 'fixed' ? (job.fixedAmount ?? 0n) : balance;
      return amount > balance ? `Not enough ${token.symbol} in this wallet` : amount;
    };

    let amount = await resolveAmount();
    if (typeof amount === 'string') {
      store.patchItem(id, {
        transfer_state: 'skipped',
        reason: amount,
        ...(item.fund_state === 'success' ? {} : { fund_state: 'skipped' }),
      });
      return false;
    }

    // Simulate BEFORE funding gas: a token that blocks transfers then costs the Master Gas Wallet nothing.
    await chain.simulateTransfer(token.address, wallet, job.destination, amount);
    const estimate = await chain.estimateGas({
      from: wallet,
      to: token.address,
      data: transferData(job.destination, amount),
    });
    const gasLimit = gasLimitFor(estimate, cfg.limitBufferPct, maxGas(chain));
    const sweepGas = job.autoSweep && !isMaster && master ? await this.#nativeGas(chain, master) : 0n;
    const transferTx = { to: token.address, value: 0n, data: transferData(job.destination, amount), gas: gasLimit };
    let transferExtra = await extraFee(chain, transferTx);
    const sweepExtra = sweepGas > 0n && master ? await this.#coinExtra(chain, master, sweepGas) : 0n;

    let range = await this.#gasPriceRange(chain);
    let gasPrice: bigint | null = null;
    let bnb = await chain.nativeBalance(wallet);
    let funded = false;
    for (let round = 0; ; round++) {
      const required = requiredBnb({
        transferGasLimit: gasLimit,
        sweepGasLimit: sweepGas,
        gasPrice: range.price,
        safetyBufferPct: cfg.safetyBufferPct,
        extraFee: transferExtra + sweepExtra,
      });
      gasPrice = affordableGasPrice(bnb, gasLimit, range, transferExtra);
      store.patchItem(id, {
        ...(round === 0 ? { current_bnb: bnb.toString() } : {}),
        required_bnb: required.toString(),
        gas_limit: gasLimit.toString(),
      });
      const canFund = job.autoFund && !isMaster && master !== null;
      // The first round funds the full buffer; later rounds only need to cover the transfer fee.
      if (gasPrice !== null && (bnb >= required || round > 0 || !canFund)) break;
      if (!canFund) {
        throw new StepFailed(
          `Not enough ${coin} for gas: has ${formatBnb(bnb)}, needs ${formatBnb(gasLimit * range.floor + transferExtra)}`,
        );
      }
      if (round >= MAX_FUND_ROUNDS) throw new StepFailed(`The gas price keeps rising. ${coin} was funded several times and is still not enough`);
      const funding = fundingAmount(required, bnb);
      await this.#fund(job, chain, store.item(id), master, funding, range.price, run);
      funded = true;
      const before = bnb;
      bnb = await chain.nativeBalance(wallet);
      if (bnb < before + funding) {
        // Do not fund again: a gas-draining bot would empty the Master Gas Wallet if this loop continued.
        throw new StepFailed(
          `The ${coin} just funded was moved out of the wallet immediately. This wallet's private key may be leaked, stop using it.`,
        );
      }
      range = await this.#gasPriceRange(chain);
      transferExtra = await extraFee(chain, transferTx);
    }
    if (!funded && item.fund_state !== 'success') store.patchItem(id, { fund_state: 'skipped' });

    if (funded) {
      amount = await resolveAmount();
      if (typeof amount === 'string') throw new StepFailed(`The balance changed after gas funding: ${amount}`);
    }
    store.patchItem(id, { transfer_state: 'running', amount: amount.toString() });
    const tx = await this.#send(run, {
      job,
      item,
      purpose: 'transfer',
      from: wallet,
      to: token.address,
      recipient: job.destination,
      value: 0n,
      data: transferData(job.destination, amount),
      gas: gasLimit,
      gasPrice,
      amount,
    });
    const final = await this.#waitFinal(chain, tx, run);
    const state = store.item(id).transfer_state;
    if (state === 'success') return true;
    throw new StepFailed(final.error ?? store.item(id).transfer_error ?? 'The token transfer failed');
  }

  /** Transfers the network's own coin, the fee comes out of the sender. Returns false when there is nothing to send. */
  async #nativeTransferPhase(job: JobRecord, chain: ChainClient, item: ItemRecord, run: ActiveRun): Promise<boolean> {
    const { store, settings } = this.#d;
    const { id, wallet } = item;
    const coin = this.#coin(job);
    const skip = (reason: string): false => {
      store.patchItem(id, { transfer_state: 'skipped', fund_state: 'skipped', reason });
      return false;
    };
    const balance = await chain.nativeBalance(wallet);
    store.patchItem(id, { fund_state: 'skipped', token_balance: balance.toString(), current_bnb: balance.toString() });
    if (balance === 0n) return skip(`No ${coin} in this wallet`);
    if (job.mode === 'threshold' && balance <= (job.minBalance ?? 0n)) return skip('The balance is not above the minimum');
    const fixed = job.mode === 'fixed' ? (job.fixedAmount ?? 0n) : null;
    const gas = await nativeTransferGas(
      chain,
      wallet,
      job.destination,
      await chain.code(job.destination),
      fixed ?? balance,
      settings.get(job.chainId).gas.limitBufferPct,
    );
    const extra = await this.#coinExtra(chain, job.destination, gas);
    const plan = planNative(balance, fixed, gas, await this.#gasPriceRange(chain), extra);
    if (!plan) return skip(fixed === null ? `The ${coin} balance does not cover the gas fee` : `Not enough ${coin} for the transfer plus the gas fee`);

    store.patchItem(id, { transfer_state: 'running', amount: plan.value.toString(), gas_limit: gas.toString() });
    const tx = await this.#send(run, {
      job,
      item,
      purpose: 'transfer',
      from: wallet,
      to: job.destination,
      recipient: job.destination,
      value: plan.value,
      data: '0x',
      gas,
      gasPrice: plan.gasPrice,
      amount: plan.value,
    });
    const final = await this.#waitFinal(chain, tx, run);
    if (store.item(id).transfer_state === 'success') return true;
    throw new StepFailed(final.error ?? store.item(id).transfer_error ?? `The ${coin} transfer failed`);
  }

  async #fund(
    job: JobRecord,
    chain: ChainClient,
    item: ItemRecord,
    master: Address,
    funding: bigint,
    gasPrice: bigint,
    run: ActiveRun,
  ): Promise<void> {
    const { store, settings } = this.#d;
    store.patchItem(item.id, { fund_state: 'running', funding_bnb: funding.toString() });
    const gas = await this.#nativeGas(chain, item.wallet);
    const extra = await this.#coinExtra(chain, item.wallet, gas);
    const cost = funding + gas * gasPrice + extra;
    const coin = this.#coin(job);
    const tx = await this.#send(run, {
      job,
      item,
      purpose: 'fund',
      from: master,
      to: item.wallet,
      recipient: item.wallet,
      value: funding,
      data: '0x',
      gas,
      gasPrice,
      amount: funding,
      precheck: async () => {
        // Runs inside the lock of the Master Gas Wallet, so parallel source wallets can never spend the same funds.
        for (let i = 0; ; i++) {
          const balance = await chain.nativeBalance(master);
          const inFlight = store
            .unresolvedTxs({ chainId: job.chainId, from: master })
            .reduce((s, t) => s + BigInt(t.value) + BigInt(t.gas_limit) * BigInt(t.gas_price) + extra, 0n);
          const available = balance - inFlight - settings.masterReserve(job.chainId);
          if (available >= cost) return;
          if (inFlight === 0n || i >= 10) {
            throw new StepFailed(
              `The Master Gas Wallet does not have enough ${coin}: needs ${formatBnb(cost)}, ${formatBnb(available > 0n ? available : 0n)} available after the reserve`,
            );
          }
          await sleep(this.#pollMs);
        }
      },
    });
    const final = await this.#waitFinal(chain, tx, run);
    if (final.status !== 'success') throw new StepFailed(final.error ?? `${coin} funding failed`);
  }

  // ---------- Step 3: sweep the leftover coins ----------

  async #sweepPhase(job: JobRecord, chain: ChainClient, item: ItemRecord, run: ActiveRun): Promise<void> {
    const { store, settings } = this.#d;
    const master = settings.masterAddress();
    if (!master) throw new StepFailed('The Master Gas Wallet is not set');
    const { id, wallet } = item;
    store.patchItem(id, { sweep_state: 'running' });
    const gas = await this.#nativeGas(chain, master);
    const coin = this.#coin(job);

    let balance = 0n;
    let fee = 0n;
    for (let round = 0; ; round++) {
      balance = await chain.nativeBalance(wallet);
      const range = await this.#gasPriceRange(chain);
      const extra = await this.#coinExtra(chain, master, gas);
      // When little is left, go down to the floor price to avoid leaving dust.
      const gasPrice = affordableGasPrice(balance - 1n, gas, range, extra) ?? range.floor;
      const plan = planSweep(balance, gas, gasPrice, extra);
      fee = plan.fee;
      store.patchItem(id, { residual_bnb: balance.toString() });
      if (plan.value === 0n || round >= MAX_SWEEP_ROUNDS) break;
      const tx = await this.#send(run, {
        job,
        item,
        purpose: 'sweep',
        from: wallet,
        to: master,
        recipient: master,
        value: plan.value,
        data: '0x',
        gas,
        gasPrice,
        amount: plan.value,
      });
      const final = await this.#waitFinal(chain, tx, run);
      if (final.status !== 'success') throw new StepFailed(final.error ?? `The ${coin} sweep failed`);
    }

    const swept = BigInt(store.item(id).swept_bnb ?? '0');
    const note =
      balance === 0n
        ? `Remaining ${coin} balance: 0`
        : `${formatBnb(balance)} ${coin} is left and cannot be moved because the sweep fee is ${formatBnb(fee)} ${coin}`;
    store.patchItem(id, {
      sweep_state: swept > 0n ? 'success' : 'skipped',
      sweep_note: note,
      ...(swept === 0n && job.kind === 'sweep' ? { reason: note } : {}),
    });
  }

  // ---------- Sending and tracking transactions ----------

  #lockKey(chain: ChainClient, address: Address): string {
    return `${chain.chainId}:${address}`;
  }

  #coin(job: JobRecord): string {
    return this.#d.network(job.chainId).nativeSymbol;
  }

  /** What the network charges a coin transfer beyond gas × gas price. */
  #coinExtra(chain: ChainClient, to: Address, gas: bigint): Promise<bigint> {
    return extraFee(chain, { to, value: 2n ** 60n, data: '0x', gas });
  }

  #checkStop(run: ActiveRun): void {
    if (run.stop) throw new StopSignal(run.stop);
  }

  async #gasPriceRange(chain: ChainClient): Promise<GasPriceRange> {
    return gasPriceRange(await chain.gasPrice(), this.#d.settings.gasPolicy(chain.chainId));
  }

  async #nativeGas(chain: ChainClient, to: Address): Promise<bigint> {
    const { settings } = this.#d;
    return nativeTransferGas(chain, settings.masterAddress() ?? to, to, await chain.code(to), 0n, settings.get(chain.chainId).gas.limitBufferPct);
  }

  async #nextNonce(chain: ChainClient, from: Address): Promise<number> {
    const { latest, pending } = await chain.nonce(from);
    const used = this.#d.store.highestUsedNonce(chain.chainId, from);
    // Public nodes may return an old nonce right after a transaction entered a block.
    return Math.max(latest, pending, used === null ? 0 : used + 1);
  }

  async #send(run: ActiveRun, p: SendParams): Promise<TxRecord> {
    const { store, vault } = this.#d;
    const chain = this.#d.chain(p.job.chainId);
    return this.#mutex.run(this.#lockKey(chain, p.from), async () => {
      for (let attempt = 0; ; attempt++) {
        this.#checkStop(run);
        await this.#flushSigned(chain, p.from);
        await p.precheck?.();
        const nonce = await this.#nextNonce(chain, p.from);
        // Last cancellation point: after this line the transaction is signed, saved and broadcast.
        this.#checkStop(run);
        const signed = vault.withKey(p.from, (key) =>
          signLegacyTx(
            { chainId: chain.chainId, nonce, gasPrice: p.gasPrice, gas: p.gas, to: p.to, value: p.value, data: p.data },
            key,
          ),
        );
        const isToken = p.purpose === 'transfer' && p.job.token !== null;
        const tx = store.insertSignedTx({
          job_id: p.job.id,
          item_id: p.item.id,
          purpose: p.purpose,
          chain_id: chain.chainId,
          from_addr: p.from,
          to_addr: p.recipient,
          token: isToken ? p.to : null,
          token_symbol: isToken ? (p.job.token?.symbol ?? null) : null,
          token_decimals: isToken ? (p.job.token?.decimals ?? null) : null,
          amount: p.amount.toString(),
          value: p.value.toString(),
          nonce,
          gas_limit: p.gas.toString(),
          gas_price: p.gasPrice.toString(),
          hash: signed.hash,
          raw: signed.raw,
        });

        const result = await this.#broadcast(chain, tx, true);
        if (result === 'sent') return store.tx(tx.id);
        if (result.retry && attempt < 3) {
          await sleep(this.#pollMs * (attempt + 1));
          continue;
        }
        throw new StepFailed(result.message);
      }
    });
  }

  /**
   * Broadcasts a transaction that is already saved and updates its status. Must run inside the sender's lock.
   * `fresh` = signed during this very call. A transaction left over from an earlier run may itself have been
   * mined, so a rejection does not mean it was never sent.
   */
  async #broadcast(
    chain: ChainClient,
    tx: TxRecord,
    fresh: boolean,
  ): Promise<'sent' | { retry: boolean; message: string }> {
    const { store } = this.#d;
    if (!tx.raw) throw new Error('The signed data of this transaction is no longer available');
    for (let attempt = 0; ; attempt++) {
      const r = await chain.broadcast(tx.raw);
      if (r.kind === 'accepted') {
        store.setTxStatus(tx.id, 'pending');
        return 'sent';
      }
      if (r.kind === 'ambiguous') {
        store.setTxStatus(tx.id, 'pending', { error: 'The RPC did not respond to the broadcast, tracking the transaction by hash' });
        return 'sent';
      }
      if (r.reason === 'nonce_too_low' || !fresh) {
        const { receipt, conclusive } = await chain.receiptFromAll(tx.hash);
        // Not certain yet: let the tracker ask several nodes several times before concluding (see #checkOnce).
        if (receipt || !conclusive || (r.reason === 'nonce_too_low' && !fresh)) {
          store.setTxStatus(tx.id, 'pending');
          return 'sent';
        }
      }
      if (r.reason === 'nonce_too_low') {
        store.setTxStatus(tx.id, 'rejected', { error: 'The nonce has already been used' });
        return { retry: true, message: "The wallet's nonce was used by another transaction" };
      }
      // A node a few blocks behind may not see the coins that just arrived: broadcast the same transaction again.
      if (r.reason === 'insufficient_funds' && attempt < 4) {
        await sleep(this.#pollMs);
        continue;
      }
      store.setTxStatus(tx.id, 'rejected', { error: r.message });
      const retry = r.reason === 'replacement';
      const message =
        r.reason === 'insufficient_funds'
          ? `The wallet does not have enough ${this.#d.network(chain.chainId).nativeSymbol} for gas`
          : r.reason === 'underpriced'
            ? 'The gas price is below what the network accepts. Raise the minimum gas price in Gas Manager.'
            : `The node rejected the transaction: ${r.message}`;
      return { retry, message };
    }
  }

  /** Broadcasts a transaction that was signed when the app closed before the broadcast was recorded. */
  async #flushSigned(chain: ChainClient, from: Address): Promise<void> {
    for (const tx of this.#d.store.unresolvedTxs({ chainId: chain.chainId, from })) {
      if (tx.status === 'signed') await this.#broadcast(chain, tx, false);
    }
  }

  /** Waits until the transaction has a conclusion. Throws StillPending when the waiting time is over. */
  async #waitFinal(chain: ChainClient, initial: TxRecord, run: ActiveRun): Promise<TxRecord> {
    const { store, settings } = this.#d;
    const deadline = performance.now() + settings.get(chain.chainId).batch.receiptTimeoutSec * 1000;
    let nextSlowCheck = performance.now() + this.#pollMs * 6;
    for (;;) {
      const tx = store.tx(initial.id);
      if (tx.status !== 'signed' && tx.status !== 'pending') return tx;
      // Wallets locked or app closing: stop waiting at once, the transaction stays pending in the database.
      if (run.stop === 'pause') throw new StopSignal('pause');
      const slow = performance.now() >= nextSlowCheck;
      if (slow) nextSlowCheck = performance.now() + this.#pollMs * 6;
      try {
        if (await this.#checkOnce(chain, tx, slow)) return store.tx(tx.id);
      } catch (err) {
        log.debug(`Could not read the receipt yet: ${errorMessage(err)}`);
      }
      if (performance.now() >= deadline) {
        throw new StillPending('The transaction was broadcast but is not confirmed yet. The app keeps tracking it by hash.');
      }
      await sleep(this.#pollMs);
    }
  }

  /**
   * One check. `deep` allows a new broadcast and the conclusion "replaced".
   * Returns true when the transaction has its final status.
   */
  async #checkOnce(chain: ChainClient, tx: TxRecord, deep: boolean): Promise<boolean> {
    const { store, settings } = this.#d;
    const receipt = await chain.receipt(tx.hash);
    if (receipt) {
      const head = await chain.blockNumber();
      const needed = BigInt(settings.get(chain.chainId).batch.confirmations - 1);
      if (head < receipt.blockNumber + needed) return false;
      // Read again after enough confirmations, in case the block was reorganised.
      const confirmed = await chain.receipt(tx.hash);
      if (!confirmed) return false;
      this.#applyReceipt(chain, tx, confirmed);
      return true;
    }
    if (!deep) return false;

    const { latest } = await chain.nonce(tx.from_addr);
    if (latest <= tx.nonce) {
      this.#dropChecks.delete(tx.id);
      if (tx.raw && tx.status === 'pending' && !(await chain.isKnownTx(tx.hash))) await chain.broadcast(tx.raw);
      return false;
    }
    // The nonce was used but there is no receipt: ask several nodes several times before concluding.
    const all = await chain.receiptFromAll(tx.hash);
    if (all.receipt || !all.conclusive) return false;
    const checks = (this.#dropChecks.get(tx.id) ?? 0) + 1;
    this.#dropChecks.set(tx.id, checks);
    if (checks < DROP_CHECKS) return false;
    this.#dropChecks.delete(tx.id);
    const message = 'The nonce was used by another transaction, and this transaction was not found on the network';
    store.setTxStatus(tx.id, 'dropped', { error: message });
    if (tx.item_id !== null) {
      if (tx.purpose === 'transfer') {
        store.patchItem(tx.item_id, { transfer_state: 'unknown', transfer_error: message });
      } else if (tx.purpose === 'fund') store.patchItem(tx.item_id, { fund_state: 'failed', fund_error: message });
      else store.patchItem(tx.item_id, { sweep_state: 'failed', sweep_error: message });
    }
    return true;
  }

  #applyReceipt(chain: ChainClient, tx: TxRecord, receipt: Receipt): void {
    const { store } = this.#d;
    chain.noteBlock(receipt.blockNumber);
    // The background tracker and the running batch may see the same receipt: record it only once.
    if (['success', 'reverted'].includes(store.tx(tx.id).status)) return;
    const price = receipt.effectiveGasPrice > 0n ? receipt.effectiveGasPrice : BigInt(tx.gas_price);
    const ok = receipt.status === 'success';
    const outOfGas = !ok && receipt.gasUsed >= BigInt(tx.gas_limit);
    const revertMessage = outOfGas
      ? 'The transaction ran out of gas. Raise the gas limit buffer and try again.'
      : 'The contract reverted the transaction on-chain';

    let itemPatch: ItemPatch | null = null;
    if (tx.item_id !== null) {
      const item = store.item(tx.item_id);
      if (tx.purpose === 'fund') {
        itemPatch = ok ? { fund_state: 'success', fund_error: null } : { fund_state: 'failed', fund_error: revertMessage };
      } else if (tx.purpose === 'sweep') {
        itemPatch = ok
          ? {
              sweep_state: 'success',
              sweep_error: null,
              swept_bnb: (BigInt(item.swept_bnb ?? '0') + BigInt(tx.value)).toString(),
            }
          : { sweep_state: 'failed', sweep_error: revertMessage };
      } else if (!ok) {
        itemPatch = { transfer_state: 'failed', transfer_error: revertMessage };
      } else {
        // Coin transfers have no log: a successful transaction means the whole value reached the recipient.
        const received = tx.token ? receivedFromLogs(receipt, tx.token, tx.from_addr, tx.to_addr) : BigInt(tx.value);
        itemPatch =
          received > 0n
            ? { transfer_state: 'success', transfer_error: null, received_amount: received.toString() }
            : {
                transfer_state: 'unknown',
                transfer_error: 'The transaction succeeded, but the token did not record a transfer to the destination',
              };
      }
    }
    store.setTxStatus(tx.id, ok ? 'success' : 'reverted', {
      error: ok ? null : revertMessage,
      gasUsed: receipt.gasUsed,
      fee: receipt.gasUsed * price + receipt.extraFee,
      blockNumber: receipt.blockNumber,
    });
    if (itemPatch && tx.item_id !== null) store.patchItem(tx.item_id, itemPatch);
  }
}
