import { ClipboardCheck } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Address, Job, PortfolioToken, TransferMode } from '../../../shared/types.ts';
import { JobPreview } from '../components/JobPreview.tsx';
import { AddressText, Button, Field, Loading, Notice, NumberField, PageHeader, Panel, TextInput, Toggle } from '../components/ui.tsx';
import { WalletPicker } from '../components/WalletPicker.tsx';
import type { PickRow } from '../components/WalletPicker.tsx';
import { api } from '../lib/api.ts';
import { bnb, shortUnits } from '../lib/format.ts';
import { useAction, usePortfolio, useReadyState, useRoute, useWallets } from '../lib/hooks.ts';
import { coin, say, tokenName, tr } from '../lib/i18n.ts';
import type { UiText } from '../lib/i18n.ts';

const MODES: [TransferMode, UiText, UiText, UiText][] = [
  ['max', 'Full balance', 'Transfers all of the token in each wallet.', 'Transfers all {coin} in each wallet, minus the gas fee. Source wallets end at 0.'],
  ['fixed', 'Fixed amount', 'Every wallet transfers the same amount.', 'Every wallet transfers the same amount of {coin}, with the gas fee on top.'],
  ['threshold', 'Only wallets above a minimum', 'Transfers all of the token from wallets whose balance is above the minimum you set.', 'Transfers all {coin} from wallets whose balance is above the minimum you set.'],
];

/** Value of the select box when the network's own coin is transferred instead of a token. */
const NATIVE = 'native';

function TokenLine({ token }: { token: PortfolioToken }) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-2 text-dim">
      {tr('{0}, {1} {1|decimal|decimals}, contract', tokenName(token.name), token.decimals)} <AddressText value={token.address} full />
    </div>
  );
}

export function TransferPage() {
  const { settings, master, activeJobId, network } = useReadyState();
  const { data: portfolio } = usePortfolio();
  const { data: wallets } = useWallets();
  const { query } = useRoute();
  const { busy, run } = useAction();

  const [tokenAddress, setTokenAddress] = useState(query.get('token') ?? '');
  const [newToken, setNewToken] = useState('');
  /** null = not edited by hand: every wallet with the token and a loaded key is selected. */
  const [picked, setPicked] = useState<ReadonlySet<Address> | null>(null);
  const [destination, setDestination] = useState('');
  const [mode, setMode] = useState<TransferMode>('max');
  const [fixedAmount, setFixedAmount] = useState('');
  const [minBalance, setMinBalance] = useState('');
  const [autoFund, setAutoFund] = useState(settings.gas.autoFund);
  const [autoSweep, setAutoSweep] = useState(settings.gas.autoSweep);
  const [concurrency, setConcurrency] = useState(settings.batch.concurrency);
  const [preview, setPreview] = useState<Job | null>(null);

  const tokens = (portfolio?.tokens ?? [])
    .filter((t) => !t.hidden && (t.holders.length > 0 || t.address === tokenAddress))
    .sort((a, b) => Number(a.suspicious) - Number(b.suspicious));
  const token = tokens.find((t) => t.address === tokenAddress);
  const isNative = tokenAddress === NATIVE;
  const symbol = isNative ? coin : token?.symbol;
  const holders = isNative ? portfolio?.native : token?.holders;
  const rows = useMemo((): PickRow[] => {
    const balances = new Map(holders?.map((h) => [h.wallet, h.balance]));
    return (wallets ?? []).map((w) => ({
      address: w.address,
      label: w.label,
      balance: balances.get(w.address) ?? '0',
      hasKey: w.hasKey,
      isMaster: w.isMaster,
    }));
  }, [wallets, holders]);
  // The Master Gas Wallet holds coins for gas, so when collecting coins it is included only if the user ticks it.
  const selected = useMemo(
    () => picked ?? new Set(rows.filter((r) => r.balance !== '0' && r.hasKey && !(isNative && r.isMaster)).map((r) => r.address)),
    [picked, rows, isNative],
  );

  if (!portfolio || !wallets) return <Loading />;
  if (preview) {
    return (
      <>
        <PageHeader title={tr('Transaction preview')} />
        <JobPreview job={preview} onBack={() => setPreview(null)} />
      </>
    );
  }

  const selectToken = (address: string): void => {
    setTokenAddress(address);
    setPicked(null);
  };
  const missing = !symbol
    ? tr('Choose {coin} or a token to continue')
    : selected.size === 0
      ? tr('Select at least one source wallet')
      : destination.trim() === ''
        ? tr('Enter a destination wallet to continue')
        : mode === 'fixed' && fixedAmount.trim() === ''
          ? isNative
            ? tr('Enter the {coin} amount')
            : tr('Enter the token amount')
          : mode === 'threshold' && minBalance.trim() === ''
            ? tr('Enter the minimum balance')
            : null;

  return (
    <>
      <PageHeader title={tr('Batch token transfer')} />
      {activeJobId && (
        <div className="mb-5">
          <Notice tone="info" actions={<a href={`#/jobs/${activeJobId}`} className="underline">{tr('View progress')}</a>}>
            {tr('A batch is running. You can still create a preview, but you can run it only after that batch finishes.')}
          </Notice>
        </div>
      )}
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="space-y-5">
          <Panel title={tr('{coin} or token')}>
            <div className="grid gap-4 md:grid-cols-2">
              <Field label={tr('Asset to transfer')}>
                {(id) => (
                  <select id={id} className="field" value={tokenAddress} onChange={(e) => selectToken(e.target.value)}>
                    <option value="">{tr('Choose {coin} or a token held by your wallets')}</option>
                    <option value={NATIVE}>
                      {tr('{coin}: {0} in {1} {1|wallet|wallets}', shortUnits(portfolio.nativeTotal, 18, 6), portfolio.native.length)}
                    </option>
                    {tokens.map((t) => (
                      <option key={t.address} value={t.address}>
                        {tr('{0}: {1} in {2} {2|wallet|wallets}{3}', t.symbol, shortUnits(t.total, t.decimals, 4), t.holders.length, t.suspicious ? tr(' (suspicious)') : '')}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <Field label={tr('Or enter another contract')}>
                {(id) => (
                  <div className="flex gap-2">
                    <TextInput id={id} mono placeholder="0x…" value={newToken} onChange={(e) => setNewToken(e.target.value)} />
                    <Button
                      busy={busy}
                      disabled={newToken.trim() === ''}
                      onClick={() =>
                        void run(() => api.addToken(newToken.trim()), (t) => tr('Added {0}', t.symbol)).then((t) => {
                          if (!t) return;
                          selectToken(t.address);
                          setNewToken('');
                        })
                      }
                    >
                      {tr('Use')}
                    </Button>
                  </div>
                )}
              </Field>
            </div>
            {token && <TokenLine token={token} />}
            {isNative && <p className="mt-3 text-dim">{tr('The native coin of {0}, not a wrapped token such as W{coin}.', say(network.name))}</p>}
            {token?.suspicious && (
              <div className="mt-3">
                <Notice tone="warn">{tr('This token name looks like a scam. Do not open any link in a token name.')}</Notice>
              </div>
            )}
          </Panel>

          <Panel title={tr('Source wallets')} flush>
            {symbol ? (
              <WalletPicker key={tokenAddress} rows={rows} selected={selected} onChange={setPicked} symbol={symbol} decimals={token?.decimals ?? 18} />
            ) : (
              <p className="py-10 text-center text-dim">{tr('Choose {coin} or a token to see the wallets holding it')}</p>
            )}
          </Panel>
        </div>

        <div className="space-y-5">
          <Panel title={tr('Destination and amount')}>
            <div className="space-y-4">
              <Field label={tr('Destination wallet')} hint={tr('Paste the address, then compare all of it, not just the first and last few characters.')}>
                {(id) => <TextInput id={id} mono placeholder="0x…" value={destination} onChange={(e) => setDestination(e.target.value)} />}
              </Field>
              <fieldset>
                <legend className="mb-1.5 font-medium">{tr('Transfer mode')}</legend>
                <div className="space-y-2">
                  {MODES.map(([id, label, tokenNote, nativeNote]) => (
                    <label key={id} className="flex items-start gap-2.5">
                      <input type="radio" name="mode" className="mt-[3px] shrink-0" checked={mode === id} onChange={() => setMode(id)} />
                      <span>
                        {tr(label)}
                        <span className="block text-[13px] text-faint">{tr(isNative ? nativeNote : tokenNote)}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
              {mode === 'fixed' && (
                <Field label={tr('Amount per wallet{0}', symbol ? ` (${symbol})` : '')}>
                  {(id) => <TextInput id={id} inputMode="decimal" placeholder={isNative ? tr('For example 0.01') : tr('For example 12.5')} value={fixedAmount} onChange={(e) => setFixedAmount(e.target.value)} />}
                </Field>
              )}
              {mode === 'threshold' && (
                <Field label={tr('Minimum balance{0}', symbol ? ` (${symbol})` : '')}>
                  {(id) => <TextInput id={id} inputMode="decimal" placeholder={isNative ? tr('For example 0.001') : tr('For example 10')} value={minBalance} onChange={(e) => setMinBalance(e.target.value)} />}
                </Field>
              )}
            </div>
          </Panel>

          <Panel title="Gas">
            <div className="space-y-4">
              {isNative ? (
                <>
                  <p className="text-dim">{tr('Each wallet pays its own fee in {coin}. The Master Gas Wallet is not needed, and there is no gas funding or sweep.')}</p>
                  {master && selected.has(master.address) && (
                    <Notice tone="warn">{tr('The Master Gas Wallet is selected as a source wallet. After this transfer it may have no {coin} left to fund gas.')}</Notice>
                  )}
                </>
              ) : master ? (
                <p className="flex flex-wrap items-center gap-x-1.5">
                  {tr('Master Gas Wallet')}{' '}<AddressText value={master.address} />
                  <span className="num text-dim">{master.bnb === null ? tr('balance not read yet') : `${bnb(master.bnb)} ${coin}`}</span>
                </p>
              ) : (
                <Notice tone="warn" actions={<a href="#/gas" className="underline">{tr('Set up')}</a>}>
                  {tr('No Master Gas Wallet is set, so {coin} cannot be funded automatically.')}
                </Notice>
              )}
              {!isNative && (
                <>
                  <Toggle checked={autoFund} onChange={setAutoFund} label={tr('Fund {coin} automatically for wallets short of gas')} hint={tr('Funds only the missing amount plus the buffer.')} />
                  <Toggle checked={autoSweep} onChange={setAutoSweep} label={tr('Sweep leftover {coin} back to the Master Gas Wallet automatically')} hint={tr('This includes {coin} the source wallets already held.')} />
                </>
              )}
              <NumberField label={tr('Wallets processed in parallel')} value={concurrency} onChange={setConcurrency} min={1} max={20} />
            </div>
          </Panel>

          <Button
            tone="primary"
            icon={ClipboardCheck}
            className="w-full py-2.5"
            busy={busy}
            disabled={missing !== null}
            onClick={() =>
              void run(() =>
                api.planTransfer({
                  token: tokenAddress as Address | typeof NATIVE,
                  sources: [...selected],
                  destination: destination.trim(),
                  mode,
                  fixedAmount: mode === 'fixed' ? fixedAmount.trim() : null,
                  minBalance: mode === 'threshold' ? minBalance.trim() : null,
                  autoFund: autoFund && !isNative,
                  autoSweep: autoSweep && !isNative,
                  concurrency,
                }),
              ).then((job) => setPreview(job ?? null))
            }
          >
            {missing ?? tr('Preview {0} {0|wallet|wallets}', selected.size)}
          </Button>
          <p className="text-center text-[13px] text-faint">{tr('This step only reads data from {0}. No transaction is sent.', say(network.name))}</p>
        </div>
      </div>
    </>
  );
}
