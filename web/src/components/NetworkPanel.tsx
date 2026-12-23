import { Check, ExternalLink, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { NetworkInfo } from '../../../shared/types.ts';
import { api } from '../lib/api.ts';
import { useAction, useReadyState } from '../lib/hooks.ts';
import { say, tr } from '../lib/i18n.ts';
import { AddNetworkDialog } from './AddNetworkDialog.tsx';
import { Button, cx, Dialog, Panel } from './ui.tsx';

function NetworkButton({ network: n, active, disabled, onSelect }: { network: NetworkInfo; active: boolean; disabled: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={disabled && !active}
      onClick={onSelect}
      title={tr('chain ID {0}', n.chainId)}
      className={cx(
        'inline-flex items-center gap-1.5 rounded-md border px-3 py-[7px] transition-colors disabled:cursor-not-allowed disabled:opacity-45',
        active ? 'border-accent bg-accent/12 font-semibold' : 'border-line-strong bg-raised hover:border-faint',
      )}
    >
      {active && <Check size={15} className="text-accent" />}
      {say(n.name)}
      <span className="text-[13px] font-normal text-faint">{n.nativeSymbol}</span>
    </button>
  );
}

/** Choice of the network on the Dashboard. Everything else in the app shows the network selected here. */
export function NetworkPanel() {
  const { networks, network, activeJobId } = useReadyState();
  const { busy, run } = useAction();
  const [dialog, setDialog] = useState<'add' | 'remove' | null>(null);
  const locked = busy || activeJobId !== null;

  const groups: [title: string, list: NetworkInfo[]][] = [
    ['', networks.filter((n) => !n.isTest && !n.custom)],
    [tr('Added by you'), networks.filter((n) => n.custom)],
    [tr('Test networks'), networks.filter((n) => n.isTest && !n.custom)],
  ];
  return (
    <Panel
      title={tr('Network')}
      className="mb-5"
      actions={
        <Button icon={Plus} disabled={locked} onClick={() => setDialog('add')}>
          {tr('Add network')}
        </Button>
      }
    >
      <div className="space-y-3" role="group" aria-label={tr('Network')}>
        {groups
          .filter(([, list]) => list.length > 0)
          .map(([title, list]) => (
            <div key={title || 'main'}>
              {title && <p className="mb-1.5 text-[13px] text-dim">{title}</p>}
              <div className="flex flex-wrap gap-2">
                {list.map((n) => (
                  <NetworkButton
                    key={n.chainId}
                    network={n}
                    active={n.chainId === network.chainId}
                    disabled={locked}
                    onSelect={() => {
                      if (n.chainId !== network.chainId) void run(() => api.selectNetwork(n.chainId), tr('Now using {0}', say(n.name)));
                    }}
                  />
                ))}
              </div>
            </div>
          ))}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-line pt-3 text-[13px] text-dim">
        <span className="num">{tr('chain ID {0}', network.chainId)}</span>
        <span>{network.isTest ? tr('Test network, tokens have no real value.') : tr('Transactions use real assets.')}</span>
        {network.explorer && (
          <a href={network.explorer} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 underline hover:text-ink">
            {new URL(network.explorer).host} <ExternalLink size={13} />
          </a>
        )}
        {network.custom && (
          <Button tone="ghost" icon={Trash2} disabled={locked} onClick={() => setDialog('remove')} className="-my-1">
            {tr('Remove this network')}
          </Button>
        )}
      </div>
      {activeJobId && <p className="mt-2 text-[13px] text-dim">{tr('You can change the network after the running batch ends.')}</p>}
      {network.leavesDust && (
        <p className="mt-2 text-[13px] text-dim">
          {tr('Part of the fee on this network is known only after a transaction is sent. The app keeps a margin for it, so a very small amount of {coin} stays in each emptied wallet.')}
        </p>
      )}
      {dialog === 'add' && <AddNetworkDialog onClose={() => setDialog(null)} />}
      {dialog === 'remove' && (
        <Dialog
          title={tr('Remove {0}?', say(network.name))}
          onClose={() => setDialog(null)}
          footer={
            <>
              <Button onClick={() => setDialog(null)}>{tr('Keep')}</Button>
              <Button
                tone="danger"
                busy={busy}
                onClick={() =>
                  void run(() => api.deleteNetwork(network.chainId), tr('Removed {0}', say(network.name))).then((r) => {
                    if (r) setDialog(null);
                  })
                }
              >
                {tr('Remove')}
              </Button>
            </>
          }
        >
          <p>{tr('The network and its RPC are removed from the app. Your wallets, their assets and the transaction history are not touched. You can add the network again at any time.')}</p>
        </Dialog>
      )}
    </Panel>
  );
}
