import { ArrowLeftRight, History, RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';
import type { PortfolioToken } from '../../../shared/types.ts';
import { JobsTable } from '../components/JobsTable.tsx';
import { NetworkPanel } from '../components/NetworkPanel.tsx';
import { AddressText, Button, cx, Empty, Notice, PageHeader, Panel } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { ago, bnb, shortUnits, usd } from '../lib/format.ts';
import { navigate, useAction, useJobs, usePortfolio, useReadyState } from '../lib/hooks.ts';
import { coin, say, tr } from '../lib/i18n.ts';
import type { UiText } from '../lib/i18n.ts';

function Stat({ label, value, note, href, alert }: { label: string; value: string; note?: ReactNode; href: string; alert?: boolean }) {
  return (
    <a href={href} className="rounded-lg border border-line bg-surface px-4 py-3.5 transition-colors hover:border-line-strong">
      <p className="text-dim">{label}</p>
      <p className={cx('num mt-1 text-2xl font-semibold', alert && 'text-bad')}>{value}</p>
      <p className="num mt-0.5 min-h-5 text-[13px] text-faint">{note}</p>
    </a>
  );
}

function Setup() {
  const { dashboard, secrets, master, vault, network } = useReadyState();
  const steps: [done: boolean, title: UiText, note: UiText, href: string][] = [
    [dashboard.walletCount > 0, 'Import source wallets', 'Paste a list of private keys or choose a TXT or CSV file.', '#/wallets'],
    [master !== null, 'Choose a Master Gas Wallet to fund gas', 'This wallet sends {coin} to the source wallets and gets the leftover {coin} back.', '#/gas'],
    [vault.encrypted, 'Create an encrypted vault (optional)', 'Without it, private keys are gone when the app closes.', '#/settings'],
    ...(network.indexers.length > 0
      ? ([
          [
            Object.values(secrets.indexers).some((i) => i.configured),
            'Add an indexer API key (optional)',
            'Needed to find less common tokens in your wallets automatically.',
            '#/settings',
          ],
        ] as [boolean, UiText, UiText, string][])
      : []),
  ];
  if (steps.every(([done]) => done) || (dashboard.walletCount > 0 && master)) return null;
  return (
    <Panel title={tr('First-time setup')} className="mb-5" flush>
      <ul>
        {steps.map(([done, title, note, href]) => (
          <li key={title} className="border-t border-line first:border-t-0">
            <a href={href} className="flex items-start gap-3 px-4 py-3 hover:bg-raised/50">
              <input type="checkbox" checked={done} readOnly tabIndex={-1} aria-label={done ? tr('Done') : tr('Not done')} className="pointer-events-none mt-[3px]" />
              <span>
                <span className={done ? 'text-dim line-through' : 'font-semibold'}>{tr(title)}</span>
                <span className="block text-[13px] text-faint">{tr(note)}</span>
              </span>
            </a>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** Tokens ranked by value. The single-colour bar only shows the size, the number is always next to it. */
function TopTokens({ tokens }: { tokens: PortfolioToken[] }) {
  const top = tokens.filter((t) => !t.hidden && !t.suspicious && t.holders.length > 0).slice(0, 8);
  if (top.length === 0) return <p className="py-6 text-center text-dim">{tr('No tokens yet')}</p>;
  const max = BigInt(top[0]?.totalUsdMicros ?? '0');
  return (
    <ul className="space-y-3">
      {top.map((t) => {
        const value = BigInt(t.totalUsdMicros ?? '0');
        const pct = max > 0n ? Number((value * 1000n) / max) / 10 : 0;
        return (
          <li key={t.address}>
            <a href={`#/portfolio?token=${t.address}`} className="group block">
              <div className="flex items-baseline justify-between gap-3">
                <span className="truncate">
                  <span className="font-semibold group-hover:underline">{t.symbol}</span>{' '}
                  <span className="num text-dim">{shortUnits(t.total, t.decimals, 4)}</span>
                </span>
                <span className="num">{t.totalUsdMicros === null ? <span className="text-faint">{tr('no price')}</span> : usd(t.totalUsdMicros)}</span>
              </div>
              {max > 0n && (
                <div className="mt-1.5 h-1.5 rounded-full bg-line">
                  <div className="h-full rounded-full bg-accent" style={{ width: `${value > 0n ? Math.max(pct, 0.6) : 0}%` }} />
                </div>
              )}
            </a>
          </li>
        );
      })}
    </ul>
  );
}

export function DashboardPage() {
  const state = useReadyState();
  const { data: portfolio } = usePortfolio();
  const { data: jobs } = useJobs();
  const { busy, run } = useAction();
  const { dashboard: d, scan, networkStatus, interruptedJobIds, network } = state;
  const unpriced = portfolio?.tokens.filter((t) => !t.hidden && t.holders.length > 0 && t.priceUsd === null).length ?? 0;

  return (
    <>
      <PageHeader title="Dashboard">
        <span className="num text-[13px] text-faint">{tr('Balances updated: {0}', ago(scan.finishedAt))}</span>
        <Button
          icon={RefreshCw}
          busy={busy || scan.running}
          disabled={d.walletCount === 0}
          onClick={() => void run(() => api.scan(false))}
        >
          {tr('Refresh balances')}
        </Button>
        <Button tone="primary" icon={ArrowLeftRight} disabled={d.walletCount === 0} onClick={() => navigate('transfer')}>
          {tr('Batch transfer')}
        </Button>
      </PageHeader>

      <NetworkPanel />

      <div className="mb-5 space-y-3 empty:hidden">
        {networkStatus.checkedAt !== null && !networkStatus.connected && (
          <Notice tone="bad" title={tr('Could not connect to any RPC')} actions={<a href="#/settings" className="underline">{tr('Open Settings')}</a>}>
            {tr('Check your Internet connection or add another RPC. The balances shown are old.')}
          </Notice>
        )}
        {interruptedJobIds.map((id) => (
          <Notice key={id} tone="warn" actions={<a href={`#/jobs/${id}`} className="underline">{tr('View and resume')}</a>}>
            {tr('A batch was interrupted. Transactions already broadcast are checked against the blockchain and are not sent again.')}
          </Notice>
        ))}
        {scan.error && <Notice tone="bad" title={tr('The last scan failed')}>{say(scan.error)}</Notice>}
        {scan.warnings.map((w) => (
          <Notice key={w} tone="info">{say(w)}</Notice>
        ))}
      </div>

      <Setup />

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-3 2xl:grid-cols-6">
        <Stat label={tr('Total wallets')} value={String(d.walletCount)} note={tr('{0} {0|key|keys} in memory', state.vault.keysInMemory)} href="#/wallets" />
        <Stat label={tr('Total {coin}')} value={bnb(d.totalBnb, 5)} note={network.isTest ? tr('Test {coin}') : usd(d.bnbUsdMicros)} href="#/wallets" />
        <Stat
          label={tr('Total token value')}
          value={usd(d.tokenUsdMicros)}
          note={unpriced > 0 ? tr('{0} {0|token|tokens} without a price not included', unpriced) : undefined}
          href="#/portfolio"
        />
        <Stat label={tr('Token types')} value={String(d.tokenTypes)} href="#/portfolio" />
        <Stat label={tr('Pending transactions')} value={String(d.pendingTxs)} href="#/history?tab=txs&status=pending" />
        <Stat label={tr('Failed transactions')} value={String(d.failedTxs)} alert={d.failedTxs > 0} href="#/history?tab=txs&status=reverted" />
      </div>

      <div className="grid items-start gap-5 xl:grid-cols-[2fr_3fr]">
        <Panel title={tr('Top tokens by value')}>
          <TopTokens tokens={portfolio?.tokens ?? []} />
        </Panel>
        <Panel title={tr('Recent batches')} flush actions={<a href="#/history" className="text-dim underline hover:text-ink">{tr('View all')}</a>}>
          {jobs && jobs.length > 0 ? (
            <JobsTable jobs={jobs.slice(0, 6)} />
          ) : (
            <Empty icon={History} title={tr('No batches yet')} />
          )}
        </Panel>
      </div>
      {state.master && (
        <p className="mt-5 flex flex-wrap items-center gap-x-2 text-dim">
          {tr('Master Gas Wallet')}{' '}<AddressText value={state.master.address} />
          <span className="num">{state.master.bnb === null ? tr('balance not read yet') : `${bnb(state.master.bnb)} ${coin}`}</span>
        </p>
      )}
    </>
  );
}
