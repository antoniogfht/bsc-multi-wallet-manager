import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { UseQueryResult } from '@tanstack/react-query';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { AppState, Job, JobSummary, Portfolio, WalletRow } from '../../../shared/types.ts';
import { api } from './api.ts';
import { say, tr } from './i18n.ts';
import { toast } from './toast.ts';

export function useAppState(): UseQueryResult<AppState> {
  return useQuery({
    queryKey: ['state'],
    queryFn: api.state,
    refetchInterval: (q) => (q.state.data?.scan.running || q.state.data?.activeJobId ? 1000 : 4000),
  });
}

/** Pages are rendered only after the state has loaded, so inside a page the data always exists. */
export function useReadyState(): AppState {
  const { data } = useAppState();
  if (!data) throw new Error(tr('The app state is not ready yet'));
  return data;
}

export const useWallets = (): UseQueryResult<WalletRow[]> => useQuery({ queryKey: ['wallets'], queryFn: api.wallets });
export const usePortfolio = (refetchMs: number | false = false): UseQueryResult<Portfolio> =>
  useQuery({ queryKey: ['portfolio'], queryFn: api.portfolio, refetchInterval: refetchMs });
export const useJobs = (): UseQueryResult<JobSummary[]> => useQuery({ queryKey: ['jobs'], queryFn: api.jobs });

export function useJob(id: string): UseQueryResult<Job> {
  return useQuery({
    queryKey: ['job', id],
    queryFn: () => api.job(id),
    refetchInterval: (q) => {
      const job = q.state.data;
      if (job?.status === 'running') return 1000;
      return job && job.totals.pending > 0 ? 5000 : false;
    },
  });
}

/** Reloads wallets and portfolio when the server finished a scan, or the network or lock state changed. */
export function useSyncOnChange(state: AppState | undefined): void {
  const client = useQueryClient();
  const signature = state
    ? [
        state.network.chainId,
        state.scan.finishedAt,
        state.activeJobId,
        state.vault.keysInMemory,
        state.dashboard.walletCount,
        state.master?.address,
      ].join('|')
    : '';
  useEffect(() => {
    for (const key of ['wallets', 'portfolio', 'jobs', 'txs', 'job']) void client.invalidateQueries({ queryKey: [key] });
  }, [client, signature]);
}

/** Runs an action: blocks double clicks, shows errors as toasts and refreshes data when done. */
export function useAction(): {
  busy: boolean;
  run: <T>(fn: () => Promise<T>, success?: string | ((r: T) => string)) => Promise<T | undefined>;
} {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const run = useCallback(
    async <T>(fn: () => Promise<T>, success?: string | ((r: T) => string)): Promise<T | undefined> => {
      setBusy(true);
      try {
        const result = await fn();
        if (success) toast.good(typeof success === 'string' ? success : success(result));
        await client.invalidateQueries();
        return result;
      } catch (err) {
        toast.bad(say(err instanceof Error ? err.message : String(err)));
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [client],
  );
  return { busy, run };
}

/** Tells the server that the user is active. Counts real input only, not polling. */
export function useActivityPing(): void {
  useEffect(() => {
    let last = 0;
    const onInput = (): void => {
      if (Date.now() - last < 20_000) return;
      last = Date.now();
      void api.activity().catch(() => undefined);
    };
    const events = ['pointerdown', 'keydown', 'wheel'] as const;
    for (const e of events) window.addEventListener(e, onInput, { passive: true });
    return () => {
      for (const e of events) window.removeEventListener(e, onInput);
    };
  }, []);
}

const subscribeHash = (fn: () => void): (() => void) => {
  window.addEventListener('hashchange', fn);
  return () => window.removeEventListener('hashchange', fn);
};

export function useRoute(): { page: string; param: string | undefined; query: URLSearchParams } {
  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash);
  const [path = '', query = ''] = hash.replace(/^#\/?/, '').split('?');
  const [page = '', param] = path.split('/');
  return { page: page || 'dashboard', param, query: new URLSearchParams(query) };
}

export const navigate = (to: string): void => {
  window.location.hash = `#/${to}`;
};

export function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}
