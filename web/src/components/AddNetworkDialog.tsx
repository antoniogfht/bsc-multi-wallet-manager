import { Search } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useDeferredValue, useState } from 'react';
import type { KnownNetwork, NetworkCandidate } from '../../../shared/types.ts';
import { api } from '../lib/api.ts';
import { gwei } from '../lib/format.ts';
import { useAction, useReadyState } from '../lib/hooks.ts';
import { say, tr } from '../lib/i18n.ts';
import { allowOwnNetworks } from '../lib/ownNetworks.ts';
import { Button, Dialog, Field, Notice, Tag, TextInput, Toggle } from './ui.tsx';

/** Shown in the web version until the user allows servers outside its fixed list. */
function PermissionDialog({ onClose }: { onClose: () => void }) {
  const { vault } = useReadyState();
  return (
    <Dialog
      title={tr('Allow networks of your own?')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{tr('Not now')}</Button>
          <Button tone="primary" onClick={() => allowOwnNetworks(true)}>
            {tr('Allow and reload the page')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <p>{tr('For your protection, this page can contact only a fixed list of blockchain, token and price servers. The networks on the Dashboard all work that way.')}</p>
        <p>{tr('A network of your own needs a server that is not on that list, so the page must be allowed to contact any https address. The fixed list is one of the barriers against stolen keys: allow this only if you need another network. You can turn it off again in Settings.')}</p>
        {vault.keysInMemory > 0 && !vault.encrypted && (
          <Notice tone="warn">{tr('The page reloads, and your private keys are in memory only. Import them again afterwards, or create an encrypted vault first.')}</Notice>
        )}
        {vault.encrypted && <Notice tone="info">{tr('The page reloads. Enter your vault password again afterwards.')}</Notice>}
      </div>
    </Dialog>
  );
}

function KnownNetworks({ onPick }: { onPick: (n: KnownNetwork) => void }) {
  const { networks } = useReadyState();
  const [text, setText] = useState('');
  const query = useDeferredValue(text.trim());
  const { data: found = [] } = useQuery({ queryKey: ['known-networks', query], queryFn: () => api.searchNetworks(query), enabled: query !== '' });
  const listed = new Set(networks.map((n) => n.chainId));
  return (
    <div>
      <Field label={tr('Find a public network')} hint={tr('Search by name, coin or chain ID. The list comes with the app.')}>
        {(id) => (
          <div className="relative">
            <Search size={15} className="absolute top-1/2 left-3 -translate-y-1/2 text-faint" />
            <TextInput id={id} className="pl-9" placeholder={tr('For example Berachain, Unichain or 130')} value={text} onChange={(e) => setText(e.target.value)} />
          </div>
        )}
      </Field>
      {query !== '' && (
        <ul className="mt-2 max-h-52 overflow-auto rounded-md border border-line">
          {found.map((n) => (
            <li key={n.chainId} className="border-t border-line first:border-t-0">
              <button
                type="button"
                disabled={listed.has(n.chainId)}
                onClick={() => {
                  setText('');
                  onPick(n);
                }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-raised disabled:opacity-50"
              >
                <span className="min-w-0 flex-1 truncate">{n.name}</span>
                {n.isTest && <Tag>{tr('Test network')}</Tag>}
                {listed.has(n.chainId) && <Tag>{tr('Already in the list')}</Tag>}
                <span className="text-dim">{n.nativeSymbol}</span>
                <span className="num w-20 text-right text-faint">{n.chainId}</span>
              </button>
            </li>
          ))}
          {found.length === 0 && <li className="px-3 py-2 text-dim">{tr('No network found. Enter its RPC URL below.')}</li>}
        </ul>
      )}
    </div>
  );
}

const EMPTY = { name: '', nativeSymbol: '', explorer: '', isTest: false };

export function AddNetworkDialog({ onClose }: { onClose: () => void }) {
  const { ownNetworks } = useReadyState();
  const { busy, run } = useAction();
  const [rpcUrl, setRpcUrl] = useState('');
  const [found, setFound] = useState<NetworkCandidate | null>(null);
  const [form, setForm] = useState(EMPTY);
  if (!ownNetworks) return <PermissionDialog onClose={onClose} />;

  const check = async (url: string): Promise<void> => {
    setFound(null);
    const result = await run(() => api.detectNetwork(url));
    if (!result) return;
    setFound(result);
    const { known } = result;
    setForm(known ? { name: known.name, nativeSymbol: known.nativeSymbol, explorer: known.explorer ?? '', isTest: known.isTest } : EMPTY);
  };
  const add = async (): Promise<void> => {
    const { name, nativeSymbol, explorer, isTest } = form;
    const added = await run(
      () => api.addNetwork({ rpcUrl: rpcUrl.trim(), name, nativeSymbol, explorer: explorer.trim() || null, isTest }),
      tr('Added {0}', name),
    );
    if (added) onClose();
  };
  const known = found?.known ?? null;
  const renamed = known && (known.name !== form.name.trim() || known.nativeSymbol !== form.nativeSymbol.trim());
  const ready = found !== null && found.offeredAs === null && form.name.trim() !== '' && form.nativeSymbol.trim() !== '';

  return (
    <Dialog
      wide
      title={tr('Add network')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{tr('Close')}</Button>
          <Button tone="primary" busy={busy && found !== null} disabled={!ready} onClick={() => void add()}>
            {tr('Add and use this network')}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <KnownNetworks
          onPick={(n) => {
            setRpcUrl(n.rpcUrl);
            void check(n.rpcUrl);
          }}
        />
        <Field
          label="RPC URL"
          hint={tr('An https address. It sees your wallet addresses and transactions, never your private keys. Use the one from the official website of the network, or your own.')}
        >
          {(id) => (
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void check(rpcUrl.trim());
              }}
            >
              <TextInput
                id={id}
                mono
                placeholder="https://…"
                value={rpcUrl}
                onChange={(e) => {
                  setRpcUrl(e.target.value);
                  setFound(null);
                }}
              />
              <Button type="submit" busy={busy && found === null} disabled={rpcUrl.trim() === ''}>
                {tr('Check')}
              </Button>
            </form>
          )}
        </Field>

        {found?.offeredAs && <Notice tone="info">{tr('This RPC serves {0}, which is already in the list.', say(found.offeredAs))}</Notice>}
        {found && !found.offeredAs && (
          <>
            <Notice
              tone={known ? 'good' : 'warn'}
              title={known ? tr('Chain ID {0} is {1}', found.chainId, known.name) : tr('Chain ID {0} is not in the list of public networks', found.chainId)}
            >
              {known
                ? tr('The current gas price is {0} gwei. Fees are worked out automatically.', gwei(found.gasPrice))
                : tr('Make sure you know this network and trust its RPC. The current gas price is {0} gwei.', gwei(found.gasPrice))}
            </Notice>
            <div className="grid gap-4 md:grid-cols-2">
              <Field label={tr('Network name')}>
                {(id) => <TextInput id={id} maxLength={40} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}
              </Field>
              <Field label={tr('Coin symbol')}>
                {(id) => <TextInput id={id} maxLength={12} placeholder="ETH" value={form.nativeSymbol} onChange={(e) => setForm({ ...form, nativeSymbol: e.target.value })} />}
              </Field>
            </div>
            <Field label={tr('Block explorer (optional)')} hint={tr('Used for the links to transactions and addresses.')}>
              {(id) => <TextInput id={id} mono placeholder="https://…" value={form.explorer} onChange={(e) => setForm({ ...form, explorer: e.target.value })} />}
            </Field>
            {renamed && <Notice tone="warn">{tr('The public name of chain ID {0} is {1} ({2}).', found.chainId, known.name, known.nativeSymbol)}</Notice>}
            {!known && (
              <Toggle
                checked={form.isTest}
                onChange={(isTest) => setForm({ ...form, isTest })}
                label={tr('This is a test network')}
                hint={tr('Turn on only when its coins have no value. Private keys that are publicly known are then accepted.')}
              />
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
