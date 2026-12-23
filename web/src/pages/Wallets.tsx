import { ArrowDown, ArrowUp, ClipboardList, Coins, Download, KeyRound, Pencil, Plus, RefreshCw, Search, Trash2, Wallet } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Address, PortfolioToken, WalletRow } from '../../../shared/types.ts';
import { ImportDialog } from '../components/ImportDialog.tsx';
import { AddressText, Button, copyText, Dialog, Empty, Field, IconButton, Loading, Notice, PageHeader, Panel, Status, TableFrame, Tag, TextInput, usePages } from '../components/ui.tsx';
import { api, downloadExport } from '../lib/api.ts';
import { ago, bnb, compareBig, exactUnits, shortUnits, usd } from '../lib/format.ts';
import { useAction, usePortfolio, useReadyState, useWallets } from '../lib/hooks.ts';
import { coin, say, tokenName, tr } from '../lib/i18n.ts';

type SortKey = 'index' | 'bnb' | 'usd' | 'tokens';
const COMPARE: Record<SortKey, (a: WalletRow, b: WalletRow) => number> = {
  index: (a, b) => a.index - b.index,
  bnb: (a, b) => compareBig(a.bnb, b.bnb),
  usd: (a, b) => compareBig(a.usdMicros, b.usdMicros),
  tokens: (a, b) => a.tokenCount - b.tokenCount,
};

function Holdings({ wallet, tokens, onClose }: { wallet: WalletRow; tokens: PortfolioToken[]; onClose: () => void }) {
  const rows = tokens.flatMap((t) => {
    const h = t.holders.find((x) => x.wallet === wallet.address);
    return h && !t.hidden ? [{ t, h }] : [];
  });
  return (
    <Dialog title={wallet.label || tr('Wallet {0}', wallet.index)} wide onClose={onClose}>
      <AddressText value={wallet.address} full />
      <p className="num mt-2 mb-4 text-dim">
        {wallet.bnb === null ? tr('{coin} balance not read yet') : `${bnb(wallet.bnb, 8)} ${coin}`}, {tr('updated {0}', ago(wallet.updatedAt))}
      </p>
      {rows.length === 0 ? (
        <p className="py-6 text-center text-dim">{tr('This wallet holds no known tokens')}</p>
      ) : (
        <TableFrame>
          <table className="data-table">
            <thead>
              <tr>
                <th>Token</th>
                <th>Contract</th>
                <th className="right">{tr('Balance')}</th>
                <th className="right">USD</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ t, h }) => (
                <tr key={t.address}>
                  <td>
                    <strong>{t.symbol}</strong> <span className="text-faint">{tokenName(t.name)}</span>
                  </td>
                  <td>
                    <AddressText value={t.address} />
                  </td>
                  <td className="right">{exactUnits(h.balance, t.decimals)}</td>
                  <td className="right">{usd(h.usdMicros)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableFrame>
      )}
    </Dialog>
  );
}

function LabelDialog({ wallet, onClose }: { wallet: WalletRow; onClose: () => void }) {
  const { busy, run } = useAction();
  const [label, setLabel] = useState(wallet.label);
  const save = (): void =>
    void run(() => api.setLabel(wallet.address, label), tr('Label saved')).then((r) => {
      if (r) onClose();
    });
  return (
    <Dialog
      title={tr('Edit wallet label')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{tr('Close')}</Button>
          <Button tone="primary" busy={busy} onClick={save}>
            {tr('Save label')}
          </Button>
        </>
      }
    >
      <Field label={tr('Label')} hint={tr('Labels are saved only on this computer.')}>
        {(id) => (
          <TextInput id={id} maxLength={60} value={label} onChange={(e) => setLabel(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
        )}
      </Field>
    </Dialog>
  );
}

function DeleteDialog({ wallets, onClose, onDone }: { wallets: WalletRow[]; onClose: () => void; onDone: () => void }) {
  const { vault } = useReadyState();
  const { busy, run } = useAction();
  const funded = wallets.filter((w) => w.tokenCount > 0 || (w.bnb !== null && w.bnb !== '0')).length;
  return (
    <Dialog
      title={tr('Delete {0} {0|wallet|wallets}?', wallets.length)}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{tr('Keep')}</Button>
          <Button
            tone="danger"
            busy={busy}
            onClick={() =>
              void run(() => api.deleteWallets(wallets.map((w) => w.address)), tr('Deleted {0} {0|wallet|wallets}', wallets.length)).then((r) => {
                if (r) onDone();
              })
            }
          >
            {tr('Delete {0} {0|wallet|wallets}', wallets.length)}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <p>{vault.encrypted
            ? tr('Addresses and private keys will be removed from the app, both in memory and in the encrypted vault.')
            : tr('Addresses and the private keys in memory will be removed from the app.')}{' '}
          {tr('Assets on the blockchain do not change.')}</p>
        <Notice tone="warn">
          {funded > 0 && `${tr('{0} of these wallets still {0|holds|hold} assets.', funded)} `}
          {tr('Make sure you have a copy of the private keys somewhere else, because the app cannot restore them.')}
        </Notice>
      </div>
    </Dialog>
  );
}

export function WalletsPage() {
  const { scan, vault } = useReadyState();
  const { data: wallets } = useWallets();
  const { data: portfolio } = usePortfolio();
  const { busy, run } = useAction();
  const [search, setSearch] = useState('');
  const [tokenFilter, setTokenFilter] = useState('');
  const [selected, setSelected] = useState<ReadonlySet<Address>>(new Set());
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'index', desc: false });
  const [dialog, setDialog] = useState<{ kind: 'import' } | { kind: 'delete'; wallets: WalletRow[] } | { kind: 'label' | 'holdings'; wallet: WalletRow } | null>(null);

  const held = useMemo(() => (portfolio?.tokens ?? []).filter((t) => !t.hidden && t.holders.length > 0), [portfolio]);
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const holders = tokenFilter ? new Set(held.find((t) => t.address === tokenFilter)?.holders.map((h) => h.wallet)) : null;
    const list = (wallets ?? []).filter(
      (w) => (q === '' || w.address.toLowerCase().includes(q) || w.label.toLowerCase().includes(q)) && (!holders || holders.has(w.address)),
    );
    return list.sort((a, b) => (sort.desc ? -1 : 1) * COMPARE[sort.key](a, b));
  }, [wallets, held, search, tokenFilter, sort]);
  const { page, pager } = usePages(rows, 100);
  const chosen = (wallets ?? []).filter((w) => selected.has(w.address));
  const missingKeys = (wallets ?? []).filter((w) => !w.hasKey).length;
  const allSelected = rows.length > 0 && rows.every((w) => selected.has(w.address));
  const close = (): void => setDialog(null);
  const toggle = (address: Address): void => {
    const next = new Set(selected);
    if (!next.delete(address)) next.add(address);
    setSelected(next);
  };

  const sortable = (key: SortKey, label: string) => (
    <button type="button" className="inline-flex items-center gap-1 hover:text-ink" onClick={() => setSort({ key, desc: sort.key === key ? !sort.desc : key !== 'index' })}>
      {label}
      {sort.key === key && (sort.desc ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}
    </button>
  );
  const ariaSort = (key: SortKey) => (sort.key !== key ? undefined : sort.desc ? 'descending' : 'ascending');

  if (!wallets) return <Loading />;
  return (
    <>
      <PageHeader title={tr('Wallets')}>
        {wallets.length > 0 && (
          <>
            <Button icon={RefreshCw} busy={busy || scan.running} onClick={() => void run(() => api.scan(false))}>
              {tr('Refresh balances')}
            </Button>
            <Button icon={Search} disabled={scan.running} onClick={() => void run(() => api.scan(true))} title={tr('Also looks for new tokens, slower than a refresh')}>
              {tr('Scan for new tokens')}
            </Button>
            <Button icon={Download} onClick={() => void run(() => downloadExport('wallets.csv'), tr('Exported wallets.csv'))}>
              {tr('Export CSV')}
            </Button>
          </>
        )}
        <Button tone="primary" icon={Plus} onClick={() => setDialog({ kind: 'import' })}>
          {tr('Import wallets')}
        </Button>
      </PageHeader>

      {missingKeys > 0 && (
        <div className="mb-4">
          <Notice tone="warn" actions={<Button icon={KeyRound} onClick={() => setDialog({ kind: 'import' })}>{tr('Load keys again')}</Button>}>
            {tr('{0} {0|wallet has|wallets have} no private key in memory, so only {0|its balance|their balances} can be viewed.', missingKeys)}
            {!vault.encrypted && ` ${tr('You are in a temporary session. Keys are not kept after the app closes.')}`}
          </Notice>
        </div>
      )}

      {wallets.length === 0 ? (
        <Panel>
          <Empty icon={Wallet} title={tr('No wallets yet')}>
            {tr('Paste a list of private keys or choose a TXT or CSV file. The app derives the addresses and checks for duplicates.')}
          </Empty>
        </Panel>
      ) : (
        <Panel flush>
          <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
            <TextInput className="max-w-72" placeholder={tr('Search address or label')} aria-label={tr('Search wallets')} value={search} onChange={(e) => setSearch(e.target.value)} />
            <select className="field max-w-56" aria-label={tr('Filter wallets by token held')} value={tokenFilter} onChange={(e) => setTokenFilter(e.target.value)}>
              <option value="">{tr('All tokens')}</option>
              {held.map((t) => (
                <option key={t.address} value={t.address}>
                  {tr('Holding {0} ({1} {1|wallet|wallets})', t.symbol, t.holders.length)}
                </option>
              ))}
            </select>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              {chosen.length > 0 ? (
                <>
                  <span className="num text-dim">{tr('{0} {0|wallet|wallets} selected', chosen.length)}</span>
                  <Button icon={RefreshCw} disabled={scan.running} onClick={() => void run(() => api.scan(false, chosen.map((w) => w.address)))}>
                    {tr('Refresh')}
                  </Button>
                  <Button icon={ClipboardList} onClick={() => void copyText(chosen.map((w) => w.address).join('\n'), tr('{0} {0|address|addresses}', chosen.length))}>
                    {tr('Copy address')}
                  </Button>
                  <Button icon={Trash2} tone="danger" onClick={() => setDialog({ kind: 'delete', wallets: chosen })}>
                    {tr('Delete')}
                  </Button>
                </>
              ) : (
                <span className="num text-dim">
                  {tr('{0}/{1} wallets', rows.length, wallets.length)}
                </span>
              )}
            </div>
          </div>
          <TableFrame>
            <table className="data-table">
              <thead>
                <tr>
                  <th className="w-10">
                    <input
                      type="checkbox"
                      aria-label={tr('Select all filtered wallets')}
                      checked={allSelected}
                      onChange={(e) => setSelected(e.target.checked ? new Set([...selected, ...rows.map((w) => w.address)]) : new Set())}
                    />
                  </th>
                  <th aria-sort={ariaSort('index')}>{sortable('index', tr('No.'))}</th>
                  <th>{tr('Wallet address')}</th>
                  <th className="right" aria-sort={ariaSort('bnb')}>{sortable('bnb', coin)}</th>
                  <th className="right" aria-sort={ariaSort('usd')}>{sortable('usd', tr('Total USD'))}</th>
                  <th className="right" aria-sort={ariaSort('tokens')}>{sortable('tokens', tr('Token types'))}</th>
                  <th>{tr('Status')}</th>
                  <th>{tr('Blockchain connection')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {page.map((w) => (
                  <tr key={w.address}>
                    <td>
                      <input type="checkbox" aria-label={tr('Select wallet {0}', w.address)} checked={selected.has(w.address)} onChange={() => toggle(w.address)} />
                    </td>
                    <td className="num text-dim">{w.index}</td>
                    <td>
                      <AddressText value={w.address} /> {w.isMaster && <Tag title={tr('Gas funding wallet')}>{tr('Master Gas Wallet')}</Tag>}
                      {w.label && <div className="text-[13px] text-faint">{w.label}</div>}
                    </td>
                    <td className="right" title={w.bnb ? exactUnits(w.bnb, 18) : undefined}>
                      {w.bnb === null ? '—' : shortUnits(w.bnb, 18)}
                    </td>
                    <td className="right">{usd(w.usdMicros)}</td>
                    <td className="right">{w.tokenCount}</td>
                    <td>{w.hasKey ? <Status tone="good">{tr('Ready to sign')}</Status> : <Status tone="mute">{tr('View only')}</Status>}</td>
                    <td>
                      {w.scanError ? (
                        <span title={say(w.scanError)}>
                          <Status tone="bad">{tr('Balance read error')}</Status>
                        </span>
                      ) : w.updatedAt ? (
                        <span className="num">
                          <Status tone="good">{ago(w.updatedAt)}</Status>
                        </span>
                      ) : (
                        <Status tone="mute">{tr('Not scanned')}</Status>
                      )}
                    </td>
                    <td className="right whitespace-nowrap">
                      <IconButton icon={Coins} label={tr('View tokens in this wallet')} onClick={() => setDialog({ kind: 'holdings', wallet: w })} />
                      <IconButton icon={Pencil} label={tr('Edit label')} onClick={() => setDialog({ kind: 'label', wallet: w })} />
                      <IconButton icon={Trash2} label={tr('Delete wallet')} onClick={() => setDialog({ kind: 'delete', wallets: [w] })} />
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={9} className="py-8! text-center text-dim">
                      {tr('No wallets match the filter')}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </TableFrame>
          {pager}
        </Panel>
      )}

      {dialog?.kind === 'import' && <ImportDialog onClose={close} />}
      {dialog?.kind === 'label' && <LabelDialog wallet={dialog.wallet} onClose={close} />}
      {dialog?.kind === 'holdings' && <Holdings wallet={dialog.wallet} tokens={portfolio?.tokens ?? []} onClose={close} />}
      {dialog?.kind === 'delete' && (
        <DeleteDialog
          wallets={dialog.wallets}
          onClose={close}
          onDone={() => {
            setSelected(new Set());
            close();
          }}
        />
      )}
    </>
  );
}
