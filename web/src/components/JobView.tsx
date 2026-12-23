import { ArrowUpRight, Ban, Clock, Loader2, Minus, Play, RotateCcw, Square } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { ItemStatus, Job, JobItem, JobStatus, StepState, TxPurpose } from '../../../shared/types.ts';
import { api } from '../lib/api.ts';
import { bnb, exactUnits, shortUnits, when } from '../lib/format.ts';
import { useAction, useReadyState } from '../lib/hooks.ts';
import { coin, say, tr } from '../lib/i18n.ts';
import type { UiText } from '../lib/i18n.ts';
import { AddressText, Button, Dialog, Notice, Panel, ProgressBar, Status, TableFrame, usePages } from './ui.tsx';

const JOB_TEXT: Record<JobStatus, UiText> = {
  draft: 'Preview',
  running: 'Running',
  completed: 'Completed',
  partial: 'Partly done',
  cancelled: 'Cancelled',
  interrupted: 'Interrupted',
};

export function JobStatusText({ status }: { status: JobStatus }) {
  const text = tr(JOB_TEXT[status]);
  switch (status) {
    case 'running':
      return <Status tone="info" icon={Loader2} spin>{text}</Status>;
    case 'completed':
      return <Status tone="good">{text}</Status>;
    case 'partial':
    case 'interrupted':
      return <Status tone="warn">{text}</Status>;
    case 'cancelled':
      return <Status tone="mute" icon={Ban}>{text}</Status>;
    case 'draft':
      return <Status tone="mute">{text}</Status>;
  }
}

function ItemStatusText({ status }: { status: ItemStatus }) {
  switch (status) {
    case 'completed':
      return <Status tone="good">Completed</Status>;
    case 'processing':
      return <Status tone="info" icon={Loader2} spin>Processing</Status>;
    case 'queued':
    case 'ready':
      return <Status tone="mute" icon={Clock}>{tr('Waiting')}</Status>;
    case 'pending':
      return <Status tone="warn" icon={Clock}>Pending</Status>;
    case 'failed':
      return <Status tone="bad">Failed</Status>;
    case 'review':
      return <Status tone="warn">{tr('Needs checking')}</Status>;
    case 'skipped':
    case 'ineligible':
      return <Status tone="mute" icon={Minus}>Skipped</Status>;
    case 'cancelled':
      return <Status tone="mute" icon={Ban}>Cancelled</Status>;
  }
}

function StepCell({ item, purpose, state, error, note }: { item: JobItem; purpose: TxPurpose; state: StepState; error: string | null; note?: string | null }) {
  // The latest transaction of this step; earlier attempts are still listed on the History page.
  const tx = item.txs.filter((t) => t.purpose === purpose).at(-1);
  const waiting = tx?.status === 'pending' && state === 'running';
  return (
    <div>
      {state === 'success' ? (
        <Status tone="good">Success</Status>
      ) : state === 'running' ? (
        <Status tone="info" icon={Loader2} spin>{waiting ? 'Pending' : tr('Sending')}</Status>
      ) : state === 'failed' ? (
        <Status tone="bad">Failed</Status>
      ) : state === 'unknown' ? (
        <Status tone="warn">{tr('Unknown')}</Status>
      ) : state === 'skipped' ? (
        <Status tone="mute" icon={Minus}>Skipped</Status>
      ) : (
        <span className="text-faint">—</span>
      )}
      {tx && tx.status !== 'rejected' && (
        <div className="mt-0.5 text-[13px]">
          {tx.explorerUrl ? (
            <a href={tx.explorerUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 font-mono text-dim underline hover:text-ink">
              {tx.hash.slice(0, 10)}…
              <ArrowUpRight size={12} />
            </a>
          ) : (
            <span className="font-mono text-faint" title={tx.hash}>
              {tx.hash.slice(0, 10)}…
            </span>
          )}
        </div>
      )}
      {error && <p className="mt-0.5 max-w-64 text-[13px] text-bad">{say(error)}</p>}
      {!error && note && <p className="mt-0.5 max-w-64 text-[13px] text-faint">{say(note)}</p>}
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-[13px] text-faint">{label}</dt>
      <dd className="num mt-0.5">{children}</dd>
    </div>
  );
}

export function JobView({ job }: { job: Job }) {
  const { vault } = useReadyState();
  const { busy, run } = useAction();
  const [review, setReview] = useState<number[] | null>(null);
  const items = job.items.filter((i) => i.status !== 'ineligible');
  const { page, pager } = usePages(items, 100);
  const t = job.totals;
  const finished = t.completed + t.failed + t.skipped + t.cancelled + t.pending;
  const running = job.status === 'running';
  const isSweep = job.kind === 'sweep';
  const isNative = job.kind === 'transfer' && job.token === null;
  const retryable = items.filter((i) => ['failed', 'cancelled'].includes(i.status));
  const resumable = !running && items.some((i) => ['queued', 'processing', 'pending'].includes(i.status)) && job.status !== 'cancelled';
  const decimals = job.token?.decimals ?? 18;
  const symbol = job.token?.symbol ?? coin;
  const moved = items.reduce((s, i) => s + BigInt((isSweep ? i.sweptBnb : i.receivedAmount) ?? '0'), 0n);
  const stopped = running || isSweep ? [] : retryable;
  const unswept = stopped.filter((i) => i.transferState === 'success').length;
  const stranded = stopped.filter((i) => i.fundState === 'success' && i.sweepState !== 'success' && i.transferState !== 'success').length;

  return (
    <div className="space-y-5">
      <Panel>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-4 text-base">
            <JobStatusText status={job.status} />
            <span className="num text-dim">
              {tr('{0}/{1} wallets', finished, t.eligible)}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {running && (
              <Button icon={Square} tone="danger" busy={busy} onClick={() => void run(() => api.cancel(job.id), tr('Stopping. Transactions already broadcast are still tracked until they finish.'))}>
                Cancel
              </Button>
            )}
            {resumable && (
              <Button icon={Play} tone="primary" busy={busy} onClick={() => void run(() => api.resume(job.id), tr('Resuming'))}>
                {tr('Resume')}
              </Button>
            )}
            {!running && retryable.length > 0 && (
              <Button icon={RotateCcw} busy={busy} onClick={() => void run(() => api.retry(job.id, retryable.map((i) => i.id), false), tr('Retrying'))}>
                {job.status === 'cancelled' ? tr('Continue {0} unfinished {0|wallet|wallets}', retryable.length) : tr('Retry {0} unfinished {0|wallet|wallets}', retryable.length)}
              </Button>
            )}
            {job.status === 'interrupted' && (
              <Button icon={Ban} tone="ghost" busy={busy} onClick={() => void run(() => api.cancel(job.id), tr('Batch cancelled'))}>
                {tr('Cancel the rest')}
              </Button>
            )}
          </div>
        </div>
        <ProgressBar value={finished} total={t.eligible} label={tr('Batch progress')} />
        <dl className="mt-4 grid grid-cols-2 gap-4 md:grid-cols-4 xl:grid-cols-7">
          <Fact label={tr('Succeeded')}>{t.completed}</Fact>
          <Fact label={tr('Failed')}>{t.failed}</Fact>
          <Fact label={tr('In progress')}>{t.pending + t.inProgress}</Fact>
          <Fact label={tr('Skipped / cancelled')}>{t.skipped + t.cancelled}</Fact>
          <Fact label={isSweep ? tr('{coin} swept') : isNative ? tr('{coin} received') : tr('Tokens received')}>
            <span title={exactUnits(moved, decimals)}>{shortUnits(moved, decimals)}</span> {symbol}
          </Fact>
          <Fact label={tr('Total gas fees')}>{bnb(job.actualGasFee, 8)} {coin}</Fact>
          <Fact label={tr('Started')}>{when(job.startedAt)}</Fact>
        </dl>
        <div className="mt-4 flex flex-wrap items-center gap-x-2 border-t border-line pt-3 text-dim">
          <span>{isSweep ? tr('Sweep {coin} to Master Gas Wallet') : tr('{0} sent to', symbol)}</span>
          <AddressText value={job.destination} full />
        </div>
      </Panel>

      {resumable && vault.keysInMemory === 0 && (
        <Notice tone="warn" title={tr('No private keys in memory')}>
          {isNative ? tr('Import the source wallets again before you click Resume.') : tr('Import the source wallets and the Master Gas Wallet again before you click Resume.')}{' '}
          {tr('Results of transactions already broadcast are still checked automatically.')}
        </Notice>
      )}
      {unswept > 0 && (
        <Notice tone="info">
          {tr('{0} {0|wallet has|wallets have} finished the token transfer and only the {coin} sweep is left. Continuing will not transfer the token again.', unswept)}
        </Notice>
      )}
      {stranded > 0 && (
        <Notice
          tone="warn"
          actions={
            <a href="#/gas" className="underline">
              {tr('Open Gas Manager')}
            </a>
          }
        >
          {tr('{0} {0|wallet|wallets} received {coin} but did not finish the token transfer. Retry, or sweep the {coin} back to the Master Gas Wallet.', stranded)}
        </Notice>
      )}

      <Panel flush>
        <TableFrame>
          <table className="data-table">
            <thead>
              <tr>
                <th>{tr('Wallet')}</th>
                <th className="right">{tr('Amount')}</th>
                {!isSweep && !isNative && <th>Gas Funding</th>}
                {!isSweep && <th>{isNative ? '{coin} Transfer' : 'Token Transfer'}</th>}
                {!isNative && <th>{coin} Sweep</th>}
                <th>{tr('Status')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {page.map((i) => (
                <tr key={i.id} className="align-top [&>td]:align-top">
                  <td>
                    <AddressText value={i.wallet} />
                    {i.label && <div className="text-[13px] text-faint">{i.label}</div>}
                  </td>
                  <td className="right" title={i.amount ? exactUnits(i.amount, decimals) : undefined}>
                    {i.amount ? shortUnits(i.amount, decimals) : '—'}
                    {i.receivedAmount && i.receivedAmount !== i.amount && (
                      <div className="text-[13px] text-warn">{tr('received {0}', shortUnits(i.receivedAmount, decimals))}</div>
                    )}
                  </td>
                  {!isSweep && !isNative && (
                    <td>
                      <StepCell item={i} purpose="fund" state={i.fundState} error={i.fundError} />
                    </td>
                  )}
                  {!isSweep && (
                    <td>
                      <StepCell item={i} purpose="transfer" state={i.transferState} error={i.transferError} />
                    </td>
                  )}
                  {!isNative && (
                    <td>
                      <StepCell item={i} purpose="sweep" state={i.sweepState} error={i.sweepError} note={i.status === 'processing' ? null : i.sweepNote} />
                    </td>
                  )}
                  <td>
                    <ItemStatusText status={i.status} />
                    {i.reason && i.reason !== i.transferError && i.reason !== i.fundError && i.reason !== i.sweepError && i.reason !== i.sweepNote && (
                      <p className="mt-0.5 max-w-64 text-[13px] text-dim">{say(i.reason)}</p>
                    )}
                  </td>
                  <td className="right">
                    {!running && ['failed', 'cancelled'].includes(i.status) && (
                      <Button icon={RotateCcw} busy={busy} onClick={() => void run(() => api.retry(job.id, [i.id], false), tr('Retrying'))}>
                        {i.transferState === 'success' ? tr('Sweep {coin}') : 'Retry'}
                      </Button>
                    )}
                    {!running && i.status === 'review' && <Button onClick={() => setReview([i.id])}>{tr('I have checked')}</Button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableFrame>
        {pager}
      </Panel>

      {review && (
        <Dialog
          title={tr('Send again a transaction with an unknown result?')}
          onClose={() => setReview(null)}
          footer={
            <>
              <Button onClick={() => setReview(null)}>{tr('Do not send')}</Button>
              <Button
                tone="danger"
                onClick={() => {
                  const ids = review;
                  setReview(null);
                  void run(() => api.retry(job.id, ids, true), tr('Sending again'));
                }}
              >
                {isNative ? tr('{coin} was not transferred, send again') : tr('Token was not transferred, send again')}
              </Button>
            </>
          }
        >
          <div className="space-y-3">
            <p>{tr('The app could not tell whether the earlier transfer succeeded.')}</p>
            <Notice tone="warn">
              {tr('Open the source and destination wallets on a block explorer and look. If the {0} already arrived and you send again, the {0} may be transferred twice.', isNative ? coin : 'token')}
            </Notice>
          </div>
        </Dialog>
      )}
    </div>
  );
}
