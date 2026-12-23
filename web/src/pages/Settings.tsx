import { KeyRound, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { MIN_PASSWORD_LENGTH } from '../../../shared/constants.ts';
import type { IndexerName } from '../../../shared/types.ts';
import { Button, Dialog, Field, Notice, NumberField, PageHeader, Panel, SecretInput, Status, TableFrame, TextInput, Toggle } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { ago } from '../lib/format.ts';
import { useAction, useReadyState } from '../lib/hooks.ts';
import { rich, say, tr } from '../lib/i18n.ts';
import type { UiText } from '../lib/i18n.ts';
import { allowOwnNetworks } from '../lib/ownNetworks.ts';
import { WEB } from '../lib/version.ts';
import { useSection } from '../lib/settings.ts';

const SOURCE_TEXT = { vault: 'Saved in the encrypted vault', memory: 'In memory only', env: 'From the .env file' } as const;

function SaveButton({ dirty, busy, save }: { dirty: boolean; busy: boolean; save: () => void }) {
  return (
    <Button tone={dirty ? 'primary' : 'plain'} disabled={!dirty} busy={busy} onClick={save}>
      {tr('Save changes')}
    </Button>
  );
}

function NetworkPanel() {
  const { network, networkStatus, secrets, ownNetworks } = useReadyState();
  const { busy, run } = useAction();
  const section = useSection('rpc');
  const [rpcText, setRpcText] = useState('');
  const urls = rpcText.split(/\s+/).filter(Boolean);

  return (
    <Panel title={tr('Network and RPC')} actions={<SaveButton {...section} />}>
      <div className="space-y-5">
        <div className="grid gap-5 md:grid-cols-3">
          <div>
            <p className="mb-1.5 font-medium">{tr('Selected network')}</p>
            <p className="py-[7px]">
              <strong>{say(network.name)}</strong> <span className="num text-dim">{tr('chain ID {0}', network.chainId)}</span>
            </p>
            <a href="#/dashboard" className="text-[13px] text-dim underline hover:text-ink">
              {tr('Change the network on the Dashboard')}
            </a>
          </div>
          <NumberField label={tr('Limit per RPC')} unit={tr('requests/second')} value={section.draft.requestsPerSecond} onChange={(requestsPerSecond) => section.patch({ requestsPerSecond })} min={1} max={200} />
          <NumberField label={tr('RPC timeout')} unit={tr('milliseconds')} value={section.draft.timeoutMs} onChange={(timeoutMs) => section.patch({ timeoutMs })} min={1000} max={60000} />
        </div>
        {/* Without the user's permission the web version may contact a fixed list of servers only, so an own RPC could not work. */}
        {ownNetworks && (
          <>
            <Toggle
              checked={section.draft.useDefaultRpcs}
              onChange={(useDefaultRpcs) => section.patch({ useDefaultRpcs })}
              label={tr('Fall back to public RPCs when your own RPCs fail')}
              hint={tr('When off, only your own RPCs are used. If you have none, the app still uses public RPCs.')}
            />

            <Field
              label={tr('Your own RPCs for {0}', say(network.name))}
              hint={
                secrets.customRpcCount > 0
                  ? tr('{0} {0|RPC|RPCs} of your own set ({1}). URLs are not shown because they may contain an API key. A new list replaces the old one.', secrets.customRpcCount, secrets.customRpcSource ? tr(SOURCE_TEXT[secrets.customRpcSource]) : '')
                  : tr('One https URL per line, 10 at most. The first URL is preferred.')
              }
            >
              {(id) => (
                <textarea id={id} rows={3} className="field font-mono text-[13px]" spellCheck={false} autoComplete="off" placeholder="https://…" value={rpcText} onChange={(e) => setRpcText(e.target.value)} />
              )}
            </Field>
          </>
        )}
        <div className="flex flex-wrap gap-2">
          {ownNetworks && (
            <Button
              busy={busy}
              disabled={urls.length === 0}
              onClick={() =>
                void run(() => api.saveRpcs(urls), tr('Saved {0} {0|RPC|RPCs}', urls.length)).then((r) => {
                  if (r) setRpcText('');
                })
              }
            >
              {tr('Save RPCs')}
            </Button>
          )}
          {secrets.customRpcCount > 0 && secrets.customRpcSource !== 'env' && (
            <Button tone="ghost" busy={busy} onClick={() => void run(() => api.saveRpcs([]), tr('Your own RPCs were deleted'))}>
              {tr('Delete my RPCs')}
            </Button>
          )}
          <Button icon={RefreshCw} tone="ghost" busy={busy} onClick={() => void run(api.probe)}>
            {tr('Check again')}
          </Button>
        </div>

        {WEB && ownNetworks && (
          <Notice
            tone="info"
            actions={
              <Button disabled={busy} onClick={() => allowOwnNetworks(false)}>
                {tr('Turn off and reload')}
              </Button>
            }
          >
            {tr('Your own networks and RPCs are allowed, so this page may contact any https address. Turn this off to go back to the fixed list of servers. Networks you added are kept and hidden.')}
          </Notice>
        )}

        <TableFrame max={false}>
          <table className="data-table">
            <thead>
              <tr>
                <th>RPC</th>
                <th>{tr('Type')}</th>
                <th>{tr('Status')}</th>
                <th className="right">{tr('Latency')}</th>
                <th className="right">Block</th>
              </tr>
            </thead>
            <tbody>
              {networkStatus.endpoints.map((e, i) => (
                <tr key={`${e.label}${i}`}>
                  <td className="font-mono text-[13px]">{say(e.label)}</td>
                  <td className="text-dim">{e.custom ? tr('Your own') : tr('Public')}</td>
                  <td>
                    {e.healthy ? <Status tone="good">{tr('Working')}</Status> : <Status tone="bad">{tr('Error')}</Status>}
                    {e.error && <p className="text-[13px] text-dim">{say(e.error)}</p>}
                  </td>
                  <td className="right">{e.latencyMs === null ? '—' : `${e.latencyMs} ms`}</td>
                  <td className="right">{e.blockNumber ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableFrame>
        <p className="text-[13px] text-faint">{tr('Last checked: {0}. RPCs with the wrong chain ID are excluded.', ago(networkStatus.checkedAt))}</p>
      </div>
    </Panel>
  );
}

const INDEXERS: [IndexerName, title: string, site: string, free?: UiText][] = [
  ['binplorer', 'Ethplorer / Binplorer', 'ethplorer.io', 'free'],
  ['moralis', 'Moralis', 'moralis.com'],
  ['ankr', 'Ankr Advanced API', 'ankr.com'],
  ['nodereal', 'NodeReal MegaNode', 'nodereal.io'],
];

function IndexerRow({ name, title, site }: { name: IndexerName; title: string; site: string }) {
  const { secrets } = useReadyState();
  const { busy, run } = useAction();
  const [value, setValue] = useState('');
  const { configured, source } = secrets.indexers[name];
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="min-w-60 flex-1">
        <Field label={title} hint={configured && source ? `${tr('API key set.')} ${tr(SOURCE_TEXT[source])}.` : tr('No API key. Sign up at {0}.', site)}>
          {(id) => <SecretInput id={id} placeholder={configured ? '••••••••' : 'API key'} value={value} onChange={(e) => setValue(e.target.value)} />}
        </Field>
      </div>
      <div className="mb-6 flex gap-2">
        <Button
          busy={busy}
          disabled={value.trim() === ''}
          onClick={() => {
            const key = value.trim();
            setValue('');
            void run(() => api.saveApiKey(name, key), tr('Saved the {0} API key', title));
          }}
        >
          {tr('Save')}
        </Button>
        {configured && source !== 'env' && (
          <Button tone="ghost" busy={busy} onClick={() => void run(() => api.saveApiKey(name, null), tr('Deleted the {0} API key', title))}>
            {tr('Delete')}
          </Button>
        )}
      </div>
    </div>
  );
}

function DiscoveryPanel() {
  const { network } = useReadyState();
  const section = useSection('discovery');
  const { tokenList, openSources, indexers } = network;
  const sources = openSources.join(', ');
  return (
    <Panel title={tr('Find tokens in wallets')} actions={<SaveButton {...section} />}>
      <div className="space-y-5">
        <Toggle
          checked={section.draft.usePancakeList}
          onChange={(usePancakeList) => section.patch({ usePancakeList })}
          label={tokenList ? tr('Check against the {0}', say(tokenList)) : tr('Check against public token lists')}
          hint={tr('No API key needed. Finds only tokens that are on the list.')}
        />
        <Toggle
          checked={section.draft.useIndexers}
          onChange={(useIndexers) => section.patch({ useIndexers })}
          label={tr('List every token through external data sources')}
          hint={
            sources
              ? tr('No API key needed: uses {0}. Your wallet addresses are sent there. Private keys are not.', sources)
              : indexers.length > 0
                ? tr('No free source covers {0}. With an API key below, your wallet addresses are sent to that provider. Private keys are not.', say(network.name))
                : tr('No source can list every token on {0}. Add missing tokens by contract address on the Token portfolio page.', say(network.name))
          }
        />
        {openSources[0] && (
          <p className="text-[13px] text-dim">
            {tr('The free version of {0} allows 20 wallets per minute, 100 wallets per hour and 100 tokens per wallet. If you have more wallets, enter an API key below for a faster and fuller scan.', openSources[0])}
          </p>
        )}
        <div className="space-y-2 border-t border-line pt-4 empty:hidden">
          {INDEXERS.filter(([name]) => indexers.includes(name)).map(([name, title, site, free]) => (
            <IndexerRow key={name} name={name} title={title} site={free ? `${site}, ${tr(free)}` : site} />
          ))}
        </div>
      </div>
    </Panel>
  );
}

function BatchPanel() {
  const batch = useSection('batch');
  const refresh = useSection('refresh');
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[2fr_1fr]">
      <Panel title={tr('Batch transactions')} actions={<SaveButton {...batch} />}>
        <div className="grid gap-4 md:grid-cols-3">
          <NumberField label={tr('Parallel wallets')} value={batch.draft.concurrency} onChange={(concurrency) => batch.patch({ concurrency })} min={1} max={20} hint={tr('Lower this if the RPC reports a rate limit')} />
          <NumberField label={tr('Confirmation blocks')} value={batch.draft.confirmations} onChange={(confirmations) => batch.patch({ confirmations })} min={1} max={50} />
          <NumberField label={tr('Confirmation wait')} unit={tr('seconds')} value={batch.draft.receiptTimeoutSec} onChange={(receiptTimeoutSec) => batch.patch({ receiptTimeoutSec })} min={15} max={900} hint={tr('After this it stays Pending and is tracked in the background')} />
        </div>
      </Panel>
      <Panel title={tr('Automatic balance refresh')} actions={<SaveButton {...refresh} />}>
        <Field label={tr('Interval')}>
          {(id) => (
            <select id={id} className="field" value={refresh.draft.autoRefreshSec} onChange={(e) => refresh.patch({ autoRefreshSec: Number(e.target.value) })}>
              <option value={0}>{tr('Off')}</option>
              <option value={60}>{tr('Every minute')}</option>
              <option value={300}>{tr('Every 5 minutes')}</option>
              <option value={900}>{tr('Every 15 minutes')}</option>
              <option value={3600}>{tr('Every hour')}</option>
            </select>
          )}
        </Field>
      </Panel>
    </div>
  );
}

type VaultAction = 'enable' | 'change' | 'disable';
const VAULT_TEXT: Record<VaultAction, [title: UiText, submit: UiText, done: UiText]> = {
  enable: ['Create encrypted vault', 'Create vault', 'Encrypted vault created'],
  change: ['Change vault password', 'Change password', 'Password changed'],
  disable: ['Delete encrypted vault', 'Delete vault', 'Vault deleted, keys remain in memory only'],
};

function VaultDialog({ action, onClose }: { action: VaultAction; onClose: () => void }) {
  const { busy, run } = useAction();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [title, submit, done] = VAULT_TEXT[action];
  const needsCurrent = action !== 'enable';
  const needsNew = action !== 'disable';
  const valid = (!needsCurrent || current !== '') && (!needsNew || (next.length >= MIN_PASSWORD_LENGTH && next === repeat));
  const go = (): void => {
    const call = action === 'enable' ? () => api.enableVault(next) : action === 'change' ? () => api.changePassword(current, next) : () => api.disableVault(current);
    void run(call, tr(done)).then((r) => {
      if (r) onClose();
    });
  };
  return (
    <Dialog
      title={tr(title)}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{tr('Close')}</Button>
          <Button tone={action === 'disable' ? 'danger' : 'primary'} busy={busy} disabled={!valid} onClick={go}>
            {tr(submit)}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {action === 'enable' && (
          <Notice tone="warn" title={tr('The password cannot be recovered')}>
            {tr('Private keys and API keys are encrypted with AES-256-GCM and saved on this computer. If you forget the password, the only way back is to import again from your own copy.')}
          </Notice>
        )}
        {action === 'disable' && <Notice tone="warn">{tr('The encrypted copy on disk is deleted. Keys keep working until you lock the wallets or close the app.')}</Notice>}
        {needsCurrent && (
          <Field label={tr('Current password')}>
            {(id) => <TextInput id={id} type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />}
          </Field>
        )}
        {needsNew && (
          <>
            <Field label={action === 'change' ? tr('New password') : tr('Password')} hint={tr('At least {0} characters. A long sentence you can remember is better than a short complex string.', MIN_PASSWORD_LENGTH)}>
              {(id) => <TextInput id={id} type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />}
            </Field>
            <Field label={tr('Repeat password')} error={repeat !== '' && repeat !== next ? tr('The two passwords do not match') : null}>
              {(id) => <TextInput id={id} type="password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} />}
            </Field>
          </>
        )}
      </div>
    </Dialog>
  );
}

function SecurityPanel() {
  const { vault } = useReadyState();
  const section = useSection('security');
  const [action, setAction] = useState<VaultAction | null>(null);
  return (
    <Panel title={tr('Security')} actions={<SaveButton {...section} />}>
      <div className="grid gap-6 lg:grid-cols-[1fr_280px]">
        <div className="space-y-3">
          {vault.encrypted ? (
            <>
              <Status tone="good">{tr('Encrypted vault in use')}</Status>
              <p className="text-dim">{tr('Private keys, your own RPCs and API keys are encrypted on this computer. You enter the password each time you open the app.')}</p>
              <div className="flex flex-wrap gap-2">
                <Button icon={KeyRound} onClick={() => setAction('change')}>
                  {tr('Change password')}
                </Button>
                <Button tone="danger" onClick={() => setAction('disable')}>
                  {tr('Delete encrypted vault')}
                </Button>
              </div>
            </>
          ) : (
            <>
              <Status tone="info">{tr('Temporary session')}</Status>
              <p className="text-dim">{tr('Private keys stay in memory only and are gone when the app closes. Create an encrypted vault if you want to use the same wallets next time.')}</p>
              <Button icon={KeyRound} onClick={() => setAction('enable')}>
                {tr('Create encrypted vault')}
              </Button>
            </>
          )}
        </div>
        <NumberField
          label={tr('Auto-lock when idle')}
          unit={tr('minutes')}
          value={section.draft.autoLockMinutes}
          onChange={(autoLockMinutes) => section.patch({ autoLockMinutes })}
          min={1}
          max={240}
          hint={tr('Paused while transactions are running')}
        />
      </div>
      {action && <VaultDialog action={action} onClose={() => setAction(null)} />}
    </Panel>
  );
}

export function SettingsPage() {
  const { network } = useReadyState();
  return (
    <>
      <PageHeader title={tr('Settings')} />
      <div className="space-y-5">
        <NetworkPanel key={network.chainId} />
        <DiscoveryPanel />
        <BatchPanel key={`batch${network.chainId}`} />
        <SecurityPanel />
        <p className="text-dim">
          {rich(
            'Gas price, gas buffer and the Master Gas Wallet reserve are on the {0} page.',
            <a href="#/gas" className="underline">
              Gas Manager
            </a>,
          )}
        </p>
      </div>
    </>
  );
}
