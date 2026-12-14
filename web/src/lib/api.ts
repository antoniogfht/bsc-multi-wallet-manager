import type {
  Address,
  ApiErrorBody,
  AppState,
  ImportResult,
  IndexerName,
  Job,
  JobSummary,
  NetworkStatus,
  Paged,
  Portfolio,
  Settings,
  TokenInfo,
  TransferMode,
  TxPurpose,
  TxRow,
  TxStatus,
  WalletRow,
} from '../../../shared/types.ts';
import { getLang, tr } from './i18n.ts';

export class ApiError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** The session token lives only in page memory, never in localStorage or a cookie. */
let token: string | null = null;

async function session(): Promise<string> {
  const res = await fetch('/api/session');
  if (!res.ok) throw new ApiError('OFFLINE', tr('Cannot reach the app'));
  token = ((await res.json()) as { csrfToken: string }).csrfToken;
  return token;
}

async function send(method: string, path: string, body: unknown, retried = false): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: {
        'x-bmw-token': token ?? (await session()),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError('OFFLINE', tr('The app has stopped or lost its connection. Run START.bat again.'));
  }
  if (res.ok) return res;
  const error = ((await res.json().catch(() => null)) as ApiErrorBody | null)?.error;
  // The server just restarted: get a new token and retry exactly once.
  if (error?.code === 'BAD_TOKEN' && !retried) {
    await session();
    return send(method, path, body, true);
  }
  throw new ApiError(error?.code ?? 'HTTP', error?.message ?? tr('HTTP error {0}', res.status));
}

const get = async <T>(path: string): Promise<T> => (await send('GET', path, undefined)).json() as Promise<T>;
const post = async <T = { ok: true }>(path: string, body: unknown = {}): Promise<T> =>
  (await send('POST', path, body)).json() as Promise<T>;
const put = async <T = { ok: true }>(path: string, body: unknown): Promise<T> =>
  (await send('PUT', path, body)).json() as Promise<T>;

export interface TransferForm {
  /** 'native' = BNB. */
  token: Address | 'native';
  sources: Address[];
  destination: string;
  mode: TransferMode;
  fixedAmount: string | null;
  minBalance: string | null;
  autoFund: boolean;
  autoSweep: boolean;
  concurrency: number;
}

export interface TxQuery {
  purpose?: TxPurpose | undefined;
  status?: TxStatus | undefined;
  search?: string | undefined;
  limit: number;
  offset: number;
}

export const api = {
  state: () => get<AppState>('/api/state'),
  activity: () => post('/api/activity'),

  unlock: (password: string) => post<{ keys: number }>('/api/vault/unlock', { password }),
  lock: (force: boolean) => post('/api/vault/lock', { force }),
  enableVault: (password: string) => post('/api/vault/enable', { password }),
  changePassword: (current: string, next: string) => post('/api/vault/change-password', { current, next }),
  disableVault: (password: string) => post('/api/vault/disable', { password }),
  destroyVault: () => post('/api/vault/destroy', { confirm: 'DELETE VAULT' }),

  wallets: () => get<WalletRow[]>('/api/wallets'),
  importWallets: (text: string, dryRun: boolean) => post<ImportResult>('/api/wallets/import', { text, dryRun }),
  deleteWallets: (addresses: Address[]) => post('/api/wallets/delete', { addresses }),
  setLabel: (address: Address, label: string) => post('/api/wallets/label', { address, label }),

  portfolio: () => get<Portfolio>('/api/portfolio'),
  addToken: (address: string) => post<TokenInfo>('/api/tokens', { address }),
  hideToken: (address: Address, hidden: boolean) => post('/api/tokens/hide', { address, hidden }),
  deleteTokens: (addresses: Address[]) => post('/api/tokens/delete', { addresses }),
  scan: (discover: boolean, wallets?: Address[]) => post('/api/scan', { discover, ...(wallets ? { wallets } : {}) }),

  setMaster: (input: { privateKey: string } | { address: Address }) => post<{ address: Address }>('/api/master', input),
  clearMaster: () => post('/api/master/clear'),

  jobs: () => get<JobSummary[]>('/api/jobs'),
  job: (id: string) => get<Job>(`/api/jobs/${id}`),
  planTransfer: (form: TransferForm) => post<Job>('/api/jobs/transfer', form),
  planSweep: (sources: Address[]) => post<Job>('/api/jobs/sweep', { sources }),
  execute: (id: string, confirmDestination: string) => post<Job>(`/api/jobs/${id}/execute`, { confirmDestination }),
  cancel: (id: string) => post(`/api/jobs/${id}/cancel`),
  resume: (id: string) => post(`/api/jobs/${id}/resume`),
  retry: (id: string, itemIds: number[] | null, acknowledgeReview: boolean) =>
    post(`/api/jobs/${id}/retry`, { itemIds, acknowledgeReview }),

  txs: (q: TxQuery) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '') params.set(k, String(v));
    return get<Paged<TxRow>>(`/api/txs?${params}`);
  },

  saveSettings: (s: Settings) => put<Settings>('/api/settings', s),
  saveRpcs: (urls: string[]) => put('/api/settings/rpcs', { urls }),
  saveApiKey: (name: IndexerName, value: string | null) => put('/api/settings/api-key', { name, value }),
  probe: () => post<NetworkStatus>('/api/network/probe'),
};

export type ExportKind = 'wallets.csv' | 'portfolio.csv' | 'portfolio.xlsx' | 'transactions.csv';

export async function downloadExport(kind: ExportKind): Promise<void> {
  const blob = await (await send('GET', `/api/export/${kind}${getLang() === 'vi' ? '?lang=vi' : ''}`, undefined)).blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = kind;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
