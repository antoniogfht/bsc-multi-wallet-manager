/**
 * Types shared by the backend and the frontend.
 * On-chain amounts are always passed as integer STRINGS (smallest unit / wei), never as number,
 * to avoid floating point errors.
 *
 * The app started on BNB Smart Chain. Fields with "bnb" in their name hold the native coin of whichever network they
 * belong to; the names stayed, so that databases of older versions keep working.
 */

export type Address = `0x${string}`;
export type Hash = `0x${string}`;

/** EVM chain ID, for example 1 = Ethereum, 56 = BNB Smart Chain. 31337 = local simulated chain (only with LOCAL_RPC_URL). */
export type ChainId = number;

export interface NetworkInfo {
  chainId: ChainId;
  name: string;
  nativeSymbol: string;
  explorer: string | null;
  isTest: boolean;
  /** Added by the user. */
  custom: boolean;
  /** Public token list checked during a scan. */
  tokenList: string | null;
  /** Sources that list every token of a wallet without an API key. */
  openSources: string[];
  /** Sources that do the same with the user's own API key. */
  indexers: IndexerName[];
  /** The exact fee is known only once a transaction is in a block, so a sweep leaves a tiny amount behind. */
  leavesDust: boolean;
}

/** An entry of the catalogue of public networks that comes with the app. */
export interface KnownNetwork {
  chainId: ChainId;
  name: string;
  nativeSymbol: string;
  rpcUrl: string;
  explorer: string | null;
  isTest: boolean;
}

/** What the app found out about a network from its RPC, before the user adds it. */
export interface NetworkCandidate {
  chainId: ChainId;
  known: KnownNetwork | null;
  /** Name of the network when it is already in the list. */
  offeredAs: string | null;
  gasPrice: string;
  leavesDust: boolean;
}

export interface VaultStatus {
  /** Whether an encrypted vault exists on disk. */
  encrypted: boolean;
  /** The encrypted vault is locked (password needed). Always false in a temporary session. */
  locked: boolean;
  /** Number of private keys currently in RAM. */
  keysInMemory: number;
  autoLockAt: number | null;
  unlockBlockedUntil: number | null;
}

export interface WalletRow {
  index: number;
  address: Address;
  label: string;
  hasKey: boolean;
  isMaster: boolean;
  bnb: string | null;
  /** USD in millionths (1 USD = 1_000_000). null = no price data. */
  usdMicros: string | null;
  tokenCount: number;
  updatedAt: number | null;
  scanError: string | null;
}

export type TokenSource = 'default' | 'custom' | 'list' | 'indexer';

export interface TokenInfo {
  chainId: ChainId;
  address: Address;
  name: string;
  symbol: string;
  decimals: number;
  source: TokenSource;
  hidden: boolean;
  suspicious: boolean;
  priceUsd: string | null;
  priceSource: string | null;
  priceUpdatedAt: number | null;
}

export interface TokenHolding {
  wallet: Address;
  balance: string;
  usdMicros: string | null;
  updatedAt: number;
}

export interface PortfolioToken extends TokenInfo {
  total: string;
  totalUsdMicros: string | null;
  holders: TokenHolding[];
}

export interface Portfolio {
  chainId: ChainId;
  nativePriceUsd: string | null;
  nativeTotal: string;
  nativeUsdMicros: string | null;
  native: TokenHolding[];
  tokens: PortfolioToken[];
  /** Wallets whose tokens were listed by a data source at least once, and wallets whose list was cut by the source. */
  coverage: { listed: number; truncated: number };
}

export interface ScanState {
  running: boolean;
  phase: string;
  done: number;
  total: number;
  startedAt: number | null;
  finishedAt: number | null;
  error: string | null;
  warnings: string[];
}

export type JobKind = 'transfer' | 'sweep';
export type TransferMode = 'max' | 'fixed' | 'threshold';
export type JobStatus =
  | 'draft'
  | 'running'
  | 'completed'
  | 'partial'
  | 'cancelled'
  | 'interrupted';

export type StepState =
  | 'pending'
  | 'running'
  | 'success'
  | 'failed'
  | 'skipped'
  /** The nonce was used but no receipt was found: the user must check before trying again. */
  | 'unknown';

export type ItemStatus =
  | 'ready'
  | 'ineligible'
  | 'queued'
  | 'processing'
  | 'pending'
  | 'completed'
  | 'failed'
  | 'skipped'
  | 'cancelled'
  | 'review';

export type TxPurpose = 'fund' | 'transfer' | 'sweep';
export type TxStatus =
  /** Signed and saved, not necessarily broadcast. */
  | 'signed'
  /** Broadcast, waiting for the receipt. */
  | 'pending'
  | 'success'
  | 'reverted'
  /** Refused by the nodes, never entered a mempool. */
  | 'rejected'
  /** Another transaction took the nonce. */
  | 'dropped';

export interface JobItem {
  id: number;
  wallet: Address;
  label: string;
  status: ItemStatus;
  reason: string | null;
  warning: string | null;
  tokenBalance: string | null;
  amount: string | null;
  currentBnb: string | null;
  requiredBnb: string | null;
  fundingBnb: string | null;
  estimatedFee: string | null;
  gasLimit: string | null;
  fundState: StepState;
  transferState: StepState;
  sweepState: StepState;
  fundError: string | null;
  transferError: string | null;
  sweepError: string | null;
  sweepNote: string | null;
  receivedAmount: string | null;
  sweptBnb: string | null;
  residualBnb: string | null;
  txs: TxRow[];
}

export interface JobTotals {
  items: number;
  eligible: number;
  ineligible: number;
  completed: number;
  failed: number;
  skipped: number;
  cancelled: number;
  inProgress: number;
  pending: number;
}

export interface FundingSummary {
  masterAddress: Address | null;
  masterBalance: string | null;
  masterReserve: string;
  totalFunding: string;
  totalEstimatedGas: string;
  /** Expected balance of the Master Gas Wallet right after funding, before the sweep. */
  masterAfterFunding: string | null;
  /** Expected balance of the Master Gas Wallet after the leftover coins are swept. */
  masterAfterSweep: string | null;
  walletsShortOfMaster: number;
  gasPrice: string;
}

export interface Job {
  id: string;
  chainId: ChainId;
  kind: JobKind;
  status: JobStatus;
  token: Pick<TokenInfo, 'address' | 'symbol' | 'name' | 'decimals'> | null;
  destination: Address;
  mode: TransferMode;
  fixedAmount: string | null;
  minBalance: string | null;
  autoFund: boolean;
  autoSweep: boolean;
  concurrency: number;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  totalAmount: string;
  funding: FundingSummary | null;
  warnings: string[];
  totals: JobTotals;
  actualGasFee: string;
  items: JobItem[];
}

export type JobSummary = Omit<Job, 'items'>;

export interface TxRow {
  id: number;
  jobId: string | null;
  itemId: number | null;
  purpose: TxPurpose;
  chainId: ChainId;
  from: Address;
  to: Address;
  token: Address | null;
  tokenSymbol: string | null;
  tokenDecimals: number | null;
  amount: string;
  nonce: number;
  gasLimit: string;
  gasPrice: string;
  gasUsed: string | null;
  fee: string | null;
  hash: Hash;
  status: TxStatus;
  error: string | null;
  blockNumber: string | null;
  createdAt: number;
  updatedAt: number;
  explorerUrl: string | null;
}

export interface GasSettings {
  /** % of the gas price returned by the network (100 = unchanged). */
  priceMultiplierPct: number;
  minGasPriceGwei: string;
  maxGasPriceGwei: string;
  /** % added to the estimated gas limit. */
  limitBufferPct: number;
  /** % buffer added to the coins funded to source wallets. */
  safetyBufferPct: number;
  masterReserveBnb: string;
  autoFund: boolean;
  autoSweep: boolean;
  sweepOnFailure: boolean;
}

export interface Settings {
  activeChainId: ChainId;
  gas: GasSettings;
  batch: {
    concurrency: number;
    confirmations: number;
    receiptTimeoutSec: number;
  };
  rpc: {
    requestsPerSecond: number;
    timeoutMs: number;
    useDefaultRpcs: boolean;
  };
  discovery: {
    usePancakeList: boolean;
    useIndexers: boolean;
  };
  refresh: {
    /** 0 = off. */
    autoRefreshSec: number;
  };
  security: {
    autoLockMinutes: number;
  };
}

export interface RpcEndpointStatus {
  /** Host only. The path and query are not shown because they may contain an API key. */
  label: string;
  custom: boolean;
  healthy: boolean;
  latencyMs: number | null;
  blockNumber: string | null;
  error: string | null;
}

export interface NetworkStatus {
  connected: boolean;
  blockNumber: string | null;
  gasPrice: string | null;
  checkedAt: number | null;
  endpoints: RpcEndpointStatus[];
}

export type IndexerName = 'moralis' | 'ankr' | 'nodereal' | 'binplorer';

export interface SecretStatus {
  /** Provider name -> whether a key is set and where it comes from. Never returns the key itself. */
  indexers: Record<IndexerName, { configured: boolean; source: 'vault' | 'memory' | 'env' | null }>;
  customRpcCount: number;
  customRpcSource: 'vault' | 'memory' | 'env' | null;
}

export interface MasterWallet {
  address: Address;
  hasKey: boolean;
  bnb: string | null;
  updatedAt: number | null;
}

export interface AppState {
  version: string;
  /** Whether the user may add networks and RPCs of their own. Off in the web version until the user allows it. */
  ownNetworks: boolean;
  networks: NetworkInfo[];
  network: NetworkInfo;
  networkStatus: NetworkStatus;
  vault: VaultStatus;
  settings: Settings;
  secrets: SecretStatus;
  master: MasterWallet | null;
  scan: ScanState;
  activeJobId: string | null;
  interruptedJobIds: string[];
  dashboard: {
    walletCount: number;
    totalBnb: string;
    bnbPriceUsd: string | null;
    bnbUsdMicros: string | null;
    tokenUsdMicros: string | null;
    tokenTypes: number;
    pendingTxs: number;
    failedTxs: number;
  };
}

export interface ImportLineError {
  line: number;
  message: string;
}

export interface ImportResult {
  dryRun: boolean;
  added: Address[];
  /** The wallet was already listed but its key had been removed from RAM; the key is loaded again. */
  reattached: Address[];
  duplicates: Address[];
  errors: ImportLineError[];
  persisted: boolean;
}

export interface Paged<T> {
  rows: T[];
  total: number;
}

export interface ApiErrorBody {
  error: { code: string; message: string };
}
