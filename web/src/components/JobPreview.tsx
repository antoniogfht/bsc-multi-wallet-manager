import { ArrowLeft, Send } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Job } from '../../../shared/types.ts';
import { api } from '../lib/api.ts';
import { bnb, exactUnits, gwei, shortUnits } from '../lib/format.ts';
import { navigate, useAction, useReadyState } from '../lib/hooks.ts';
import { coin, rich, say, tr } from '../lib/i18n.ts';
import { AddressText, Button, cx, Dialog, Field, Notice, Panel, Status, TableFrame, TextInput, usePages } from './ui.tsx';

function Row({ label, value, strong, tone }: { label: string; value: string; strong?: boolean; tone?: 'bad' }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5">
      <dt className="text-dim">{label}</dt>
      <dd className={cx('num text-right', strong && 'font-semibold', tone === 'bad' && 'text-bad')}>{value}</dd>
    </div>
  );
}

/** Preview and confirmation step, shared by transfers and sweeps. */
export function JobPreview({ job, onBack }: { job: Job; onBack: () => void }) {
  const { network } = useReadyState();
  const { busy, run } = useAction();
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState('');
  const [onlyProblems, setOnlyProblems] = useState(false);
  const problems = job.items.filter((i) => i.status === 'ineligible' || i.warning);
  const { page, pager } = usePages(onlyProblems ? problems : job.items, 100);
  // Block body on purpose: scrollTo returns a Promise in new Chrome versions, which React would take for a cleanup function.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);
  const isSweep = job.kind === 'sweep';
  /** Transfer of the network's own coin: the sender pays the fee, so there is no funding and no Master Gas Wallet section. */
  const isNative = job.kind === 'transfer' && job.token === null;
  const showFunding = !isSweep && !isNative;
  const decimals = job.token?.decimals ?? 18;
  const symbol = job.token?.symbol ?? coin;
  const f = job.funding;
  const { eligible, ineligible } = job.totals;
  const suffix = job.destination.slice(-6);
  const matches = typed.trim().toLowerCase() === suffix.toLowerCase();

  const discard = (): void => {
    void api.cancel(job.id).catch(() => undefined);
    onBack();
  };

  return (
    <div className="space-y-5">
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title={isSweep ? tr('Sweep {coin}') : tr('Transfer {0}', symbol)}>
          <dl>
            <Row label={tr('Total amount')} value={`${shortUnits(job.totalAmount, decimals)} ${symbol}`} strong />
            <Row label={tr('Eligible wallets')} value={String(eligible)} />
            <Row label={tr('Ineligible wallets')} value={String(ineligible)} />
            {f && <Row label={tr('Gas price')} value={`${gwei(f.gasPrice)} gwei`} />}
          </dl>
          <div className="mt-2 border-t border-line pt-3">
            <p className="text-dim">{isSweep ? tr('Master Gas Wallet receives the {coin}') : tr('Destination wallet')}</p>
            <AddressText value={job.destination} full />
            {job.token && (
              <>
                <p className="mt-2 text-dim">Contract {symbol}</p>
                <AddressText value={job.token.address} full />
              </>
            )}
          </div>
        </Panel>
        {f && (
          <Panel title={isNative ? tr('Gas fees') : tr('Gas and Master Gas Wallet')}>
            <dl>
              {showFunding && <Row label={tr('Total {coin} to fund')} value={`${bnb(f.totalFunding, 8)} ${coin}`} strong />}
              <Row label={tr('Total estimated gas')} value={`${bnb(f.totalEstimatedGas, 8)} ${coin}`} />
              {f.masterBalance !== null && (
                <>
                  <Row label={tr('Current {coin} in Master Gas Wallet')} value={`${bnb(f.masterBalance, 8)} ${coin}`} />
                  {!isSweep && f.masterAfterFunding !== null && (
                    <Row label={tr('Master Gas Wallet after funding')} value={`${bnb(f.masterAfterFunding, 8)} ${coin}`} />
                  )}
                  {job.autoSweep && f.masterAfterSweep !== null && (
                    <Row label={tr('Master Gas Wallet after the sweep')} value={`${bnb(f.masterAfterSweep, 8)} ${coin}`} />
                  )}
                  {!isSweep && <Row label={tr('Master Gas Wallet reserve')} value={`${bnb(f.masterReserve, 8)} ${coin}`} />}
                </>
              )}
            </dl>
            {isNative && (
              <p className="mt-2 border-t border-line pt-3 text-[13px] text-faint">
                {tr('Fees are paid from the {coin} of each source wallet. The Master Gas Wallet is not used.')}
                {job.mode === 'fixed' ? '' : ` ${tr('The amount above is what the destination receives, after fees.')}`}
              </p>
            )}
            {job.autoSweep && !isSweep && (
              <p className="mt-2 border-t border-line pt-3 text-[13px] text-faint">
                {tr('After the token transfer, all {coin} left in the source wallets goes to the Master Gas Wallet, including {coin} they held before.')}
              </p>
            )}
          </Panel>
        )}
      </div>

      {f && f.walletsShortOfMaster > 0 && (
        <Notice tone="warn" title={tr('The Master Gas Wallet does not have enough {coin} to fund {0} {0|wallet|wallets}', f.walletsShortOfMaster)}>
          {tr('You can run the {0} eligible {0|wallet|wallets}, go back and select fewer, add {coin} to the Master Gas Wallet, or cancel.', eligible)}
        </Notice>
      )}
      {job.warnings.map((w) => (
        <Notice key={w} tone={isSweep ? 'info' : 'warn'}>
          {say(w)}
        </Notice>
      ))}

      <Panel
        title={tr('Planned transactions')}
        flush
        actions={
          problems.length > 0 && (
            <label className="flex items-center gap-2 text-dim">
              <input type="checkbox" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} />
              {tr('Show only the {0} {0|wallet|wallets} with issues', problems.length)}
            </label>
          )
        }
      >
        <TableFrame>
          <table className="data-table">
            <thead>
              <tr>
                <th>{tr('Source wallets')}</th>
                <th className="right">{tr('{0} amount', symbol)}</th>
                <th className="right">{tr('Current {coin}')}</th>
                {showFunding && <th className="right">{tr('{coin} needed')}</th>}
                {showFunding && <th className="right">{tr('{coin} to fund')}</th>}
                <th className="right">{tr('Estimated fee')}</th>
                <th>{tr('Check result')}</th>
              </tr>
            </thead>
            <tbody>
              {page.map((i) => (
                <tr key={i.id}>
                  <td>
                    <AddressText value={i.wallet} />
                    {i.label && <span className="ml-1 text-faint">{i.label}</span>}
                  </td>
                  <td className="right" title={i.amount ? exactUnits(i.amount, decimals) : undefined}>
                    {i.amount ? shortUnits(i.amount, decimals) : '—'}
                  </td>
                  <td className="right">{i.currentBnb === null ? '—' : bnb(i.currentBnb, 8)}</td>
                  {showFunding && <td className="right">{i.requiredBnb ? bnb(i.requiredBnb, 8) : '—'}</td>}
                  {showFunding && <td className="right">{i.fundingBnb ? bnb(i.fundingBnb, 8) : '—'}</td>}
                  <td className="right">{i.estimatedFee ? bnb(i.estimatedFee, 8) : '—'}</td>
                  <td>
                    {i.status === 'ineligible' ? (
                      <span className="block max-w-80">
                        <Status tone="mute">{tr('Skipped')}</Status>
                        <span className="block text-[13px] text-dim">{i.reason && say(i.reason)}</span>
                      </span>
                    ) : (
                      <Status tone="good">{tr('Eligible')}</Status>
                    )}
                    {i.warning && <p className="mt-1 max-w-96 text-[13px] text-warn">{say(i.warning)}</p>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableFrame>
        {pager}
      </Panel>

      <div className="flex flex-wrap justify-between gap-2">
        <Button icon={ArrowLeft} onClick={discard}>
          {tr('Back to edit')}
        </Button>
        <Button tone="primary" icon={Send} disabled={eligible === 0} onClick={() => setConfirming(true)}>
          {eligible === 0 ? tr('No eligible wallets') : tr('Continue with {0} {0|wallet|wallets}', eligible)}
        </Button>
      </div>

      {confirming && (
        <Dialog
          title={network.isTest ? tr('Confirm test transactions') : tr('Confirm transfer of real assets')}
          onClose={() => setConfirming(false)}
          footer={
            <>
              <Button onClick={() => setConfirming(false)}>{tr('Not yet')}</Button>
              <Button
                tone="primary"
                busy={busy}
                disabled={!matches}
                onClick={() =>
                  void run(() => api.execute(job.id, typed)).then((r) => {
                    if (r) navigate(`jobs/${job.id}`);
                  })
                }
              >
                {isSweep ? tr('Sweep {coin}') : tr('Transfer {0}', symbol)}
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <p>
              {rich(
                'Transfer {0} from {1} on {2} to:',
                <strong>
                  {shortUnits(job.totalAmount, decimals)} {symbol}
                </strong>,
                <strong>{tr('{0} {0|wallet|wallets}', eligible)}</strong>,
                say(network.name),
              )}
            </p>
            <p className="rounded-md border border-line-strong bg-canvas p-3 font-mono break-all">
              {job.destination.slice(0, -6)}
              <span className="font-semibold text-accent">{suffix}</span>
            </p>
            <Notice tone="warn">{tr('Blockchain transactions cannot be reversed. Compare this address with your original record of the destination wallet.')}</Notice>
            <Field label={tr('Type the last 6 characters of the address above')}>
              {(id) => (
                <TextInput id={id} mono maxLength={6} value={typed} onChange={(e) => setTyped(e.target.value)} onPaste={(e) => e.preventDefault()} />
              )}
            </Field>
          </div>
        </Dialog>
      )}
    </div>
  );
}
