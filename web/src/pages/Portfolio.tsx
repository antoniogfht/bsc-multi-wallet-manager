import { ArrowLeftRight, ChevronDown, ChevronRight, Coins, Eye, EyeOff, FileSpreadsheet, FileText, Plus, Search, Trash2 } from 'lucide-react';
import { Fragment, useMemo, useState } from 'react';
import type { Address, Portfolio, PortfolioToken } from '../../../shared/types.ts';
import { AddressText, Button, Dialog, Empty, Field, IconButton, Loading, Notice, PageHeader, Panel, TableFrame, Tabs, Tag, TextInput, usePages } from '../components/ui.tsx';
import { api, downloadExport } from '../lib/api.ts';
import { ago, bnb, exactUnits, shortUnits, usd } from '../lib/format.ts';
import { navigate, useAction, usePortfolio, useReadyState, useRoute, useWallets } from '../lib/hooks.ts';
import { rich, say, tokenName, tr } from '../lib/i18n.ts';

const SOURCE = { default: 'Popular token', custom: 'Added by you', list: 'PancakeSwap', indexer: 'Indexer' } as const;

function TokenName({ token }: { token: PortfolioToken }) {
  return (
    <span>
      <strong>{token.symbol}</strong> <span className="text-faint">{tokenName(token.name)}</span>{' '}
      {token.suspicious && <Tag title={tr('The name contains a link or a reward offer, which usually means a scam token')}>{tr('Suspicious')}</Tag>}
    </span>
  );
}

function AddTokenDialog({ onClose }: { onClose: () => void }) {
  const { network } = useReadyState();
  const { busy, run } = useAction();
  const [address, setAddress] = useState('');
  return (
    <Dialog
      title={tr('Add token')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{tr('Close')}</Button>
          <Button
            tone="primary"
            busy={busy}
            disabled={address.trim() === ''}
            onClick={() =>
              void run(() => api.addToken(address.trim()), (t) => tr('Added {0}', t.symbol)).then((r) => {
                if (r) onClose();
              })
            }
          >
            {tr('Add token')}
          </Button>
        </>
      }
    >
      <Field label="Contract address" hint={tr('Name, symbol and decimals are read directly from {0}. The balance of every wallet is checked right after adding.', say(network.name))}>
        {(id) => <TextInput id={id} mono placeholder="0x…" value={address} onChange={(e) => setAddress(e.target.value)} />}
      </Field>
    </Dialog>
  );
}

/** BNB row at the top of the list, like the Assets section of BscScan. */
function NativeRows({ data, labels, open, onToggle }: { data: Portfolio; labels: Map<Address, string>; open: boolean; onToggle: () => void }) {
  return (
    <>
      <tr>
        <td>
          {data.native.length > 0 && (
            <IconButton icon={open ? ChevronDown : ChevronRight} label={open ? tr('Collapse') : tr('Show wallets holding it')} aria-expanded={open} onClick={onToggle} />
          )}
        </td>
        <td>
          <strong>BNB</strong> <span className="text-faint">{tr('Native coin')}</span>
        </td>
        <td className="text-faint">—</td>
        <td className="right">{data.native.length}</td>
        <td className="right" title={exactUnits(data.nativeTotal, 18)}>
          {bnb(data.nativeTotal)}
        </td>
        <td className="right">{data.nativePriceUsd ? `$${Number(data.nativePriceUsd).toLocaleString('en-US', { maximumSignificantDigits: 6 })}` : '—'}</td>
        <td className="right">{usd(data.nativeUsdMicros)}</td>
        <td className="whitespace-nowrap text-dim">Blockchain</td>
        <td className="right whitespace-nowrap">
          {data.native.length > 0 && <IconButton icon={ArrowLeftRight} label={tr('Transfer BNB')} onClick={() => navigate('transfer?token=native')} />}
        </td>
      </tr>
      {open &&
        data.native.map((h) => (
          <tr key={h.wallet} className="bg-canvas/60">
            <td />
            <td colSpan={3}>
              <AddressText value={h.wallet} />
              <span className="ml-1 text-faint">{labels.get(h.wallet)}</span>
            </td>
            <td className="right">{exactUnits(h.balance, 18)}</td>
            <td />
            <td className="right">{usd(h.usdMicros)}</td>
            <td colSpan={2} className="text-[13px] text-faint">
              {ago(h.updatedAt)}
            </td>
          </tr>
        ))}
    </>
  );
}

function ByToken({ data, showNative, tokens, labels, openToken }: { data: Portfolio; showNative: boolean; tokens: PortfolioToken[]; labels: Map<Address, string>; openToken: string | null }) {
  const { busy, run } = useAction();
  const [open, setOpen] = useState<string | null>(openToken);
  const { page, pager } = usePages(tokens, 100);
  return (
    <>
      <TableFrame>
        <table className="data-table">
          <thead>
            <tr>
              <th className="w-10" />
              <th>Token</th>
              <th>Contract address</th>
              <th className="right">{tr('Holders')}</th>
              <th className="right">{tr('Total balance')}</th>
              <th className="right">{tr('Price')}</th>
              <th className="right">{tr('USD value')}</th>
              <th>{tr('Source')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {showNative && page[0] === tokens[0] && <NativeRows data={data} labels={labels} open={open === 'native'} onToggle={() => setOpen(open === 'native' ? null : 'native')} />}
            {page.map((t) => (
              <Fragment key={t.address}>
                <tr>
                  <td>
                    {t.holders.length > 0 && (
                      <IconButton
                        icon={open === t.address ? ChevronDown : ChevronRight}
                        label={open === t.address ? tr('Collapse') : tr('Show wallets holding it')}
                        aria-expanded={open === t.address}
                        onClick={() => setOpen(open === t.address ? null : t.address)}
                      />
                    )}
                  </td>
                  <td>
                    <TokenName token={t} />
                  </td>
                  <td>
                    <AddressText value={t.address} />
                  </td>
                  <td className="right">{t.holders.length}</td>
                  <td className="right" title={exactUnits(t.total, t.decimals)}>
                    {shortUnits(t.total, t.decimals)}
                  </td>
                  <td className="right" title={t.priceSource ? tr('Source: {0}, {1}', t.priceSource, ago(t.priceUpdatedAt)) : undefined}>
                    {t.priceUsd ? `$${Number(t.priceUsd).toLocaleString('en-US', { maximumSignificantDigits: 6 })}` : '—'}
                  </td>
                  <td className="right">{usd(t.totalUsdMicros)}</td>
                  <td className="whitespace-nowrap text-dim">{tr(SOURCE[t.source])}</td>
                  <td className="right whitespace-nowrap">
                    {t.holders.length > 0 && !t.hidden && (
                      <IconButton icon={ArrowLeftRight} label={tr('Transfer {0}', t.symbol)} onClick={() => navigate(`transfer?token=${t.address}`)} />
                    )}
                    <IconButton
                      icon={t.hidden ? Eye : EyeOff}
                      label={t.hidden ? tr('Show token again') : tr('Hide token')}
                      disabled={busy}
                      onClick={() => void run(() => api.hideToken(t.address, !t.hidden), t.hidden ? tr('{0} is shown again', t.symbol) : tr('{0} is hidden', t.symbol))}
                    />
                    {t.source === 'custom' && (
                      <IconButton icon={Trash2} label={tr('Remove added token')} disabled={busy} onClick={() => void run(() => api.deleteTokens([t.address]), tr('Removed {0}', t.symbol))} />
                    )}
                  </td>
                </tr>
                {open === t.address &&
                  t.holders.map((h) => (
                    <tr key={h.wallet} className="bg-canvas/60">
                      <td />
                      <td colSpan={3}>
                        <AddressText value={h.wallet} />
                        <span className="ml-1 text-faint">{labels.get(h.wallet)}</span>
                      </td>
                      <td className="right">{exactUnits(h.balance, t.decimals)}</td>
                      <td />
                      <td className="right">{usd(h.usdMicros)}</td>
                      <td colSpan={2} className="text-[13px] text-faint">
                        {ago(h.updatedAt)}
                      </td>
                    </tr>
                  ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </TableFrame>
      {pager}
    </>
  );
}

function ByWallet({ rows, labels }: { rows: FlatRow[]; labels: Map<Address, string> }) {
  const { page, pager } = usePages(rows, 100);
  return (
    <>
      <TableFrame>
        <table className="data-table">
          <thead>
            <tr>
              <th>{tr('Wallet')}</th>
              <th>Token</th>
              <th>Contract address</th>
              <th className="right">{tr('Balance')}</th>
              <th className="right">{tr('USD value')}</th>
            </tr>
          </thead>
          <tbody>
            {page.map((r) => (
              <tr key={`${r.wallet}${r.contract}`}>
                <td>
                  <AddressText value={r.wallet} />
                  <span className="ml-1 text-faint">{labels.get(r.wallet)}</span>
                </td>
                <td>
                  <strong>{r.symbol}</strong> <span className="text-faint">{tokenName(r.name)}</span>
                </td>
                <td>{r.contract ? <AddressText value={r.contract} /> : <span className="text-faint">{tr('Native coin')}</span>}</td>
                <td className="right">{exactUnits(r.balance, r.decimals)}</td>
                <td className="right">{usd(r.usdMicros)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableFrame>
      {pager}
    </>
  );
}

interface FlatRow {
  wallet: Address;
  symbol: string;
  name: string;
  contract: Address | null;
  balance: string;
  decimals: number;
  usdMicros: string | null;
}

export function PortfolioPage() {
  const { scan, dashboard, network } = useReadyState();
  // Scanning many wallets takes minutes: show tokens as they arrive instead of waiting for the end.
  const { data } = usePortfolio(scan.running ? 4000 : false);
  const { data: wallets } = useWallets();
  const { query } = useRoute();
  const { busy, run } = useAction();
  const linked = query.get('token');
  const [view, setView] = useState<'token' | 'wallet'>('token');
  const [search, setSearch] = useState('');
  const [show, setShow] = useState<'held' | 'all' | 'hidden'>('held');
  const [adding, setAdding] = useState(false);

  const labels = useMemo(() => new Map((wallets ?? []).map((w) => [w.address, w.label])), [wallets]);
  const tokens = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.tokens ?? []).filter(
      (t) =>
        (show === 'hidden' ? t.hidden : !t.hidden && (show === 'all' || t.holders.length > 0)) &&
        (q === '' || t.symbol.toLowerCase().includes(q) || t.name.toLowerCase().includes(q) || t.address.toLowerCase().includes(q)),
    );
  }, [data, search, show]);
  const showNative = show !== 'hidden' && (data?.native.length ?? 0) > 0 && 'bnb'.includes(search.trim().toLowerCase());
  const flat = useMemo((): FlatRow[] => {
    const q = search.trim().toLowerCase();
    const order = new Map((wallets ?? []).map((w) => [w.address, w.index]));
    const matches = (r: FlatRow): boolean =>
      [r.symbol, r.name, r.contract ?? '', r.wallet, labels.get(r.wallet) ?? ''].some((s) => s.toLowerCase().includes(q));
    const native: FlatRow[] =
      show !== 'hidden'
        ? (data?.native ?? []).map((h) => ({ wallet: h.wallet, symbol: 'BNB', name: 'BNB', contract: null, balance: h.balance, decimals: 18, usdMicros: h.usdMicros }))
        : [];
    const held = (data?.tokens ?? [])
      .filter((t) => t.hidden === (show === 'hidden'))
      .flatMap((t) =>
        t.holders.map((h) => ({ wallet: h.wallet, symbol: t.symbol, name: t.name, contract: t.address, balance: h.balance, decimals: t.decimals, usdMicros: h.usdMicros })),
      );
    return [...native, ...held].filter(matches).sort((a, b) => (order.get(a.wallet) ?? 0) - (order.get(b.wallet) ?? 0));
  }, [data, wallets, labels, search, show]);

  if (!data) return <Loading />;
  return (
    <>
      <PageHeader title={tr('Token portfolio')}>
        <Button icon={Search} busy={busy || scan.running} disabled={dashboard.walletCount === 0} onClick={() => void run(() => api.scan(true))}>
          {tr('Scan tokens')}
        </Button>
        <Button icon={FileText} onClick={() => void run(() => downloadExport('portfolio.csv'), tr('Exported portfolio.csv'))}>
          CSV
        </Button>
        <Button icon={FileSpreadsheet} onClick={() => void run(() => downloadExport('portfolio.xlsx'), tr('Exported portfolio.xlsx'))}>
          Excel
        </Button>
        <Button tone="primary" icon={Plus} onClick={() => setAdding(true)}>
          {tr('Add token')}
        </Button>
      </PageHeader>

      <p className="num mb-4 text-dim">
        {rich(
          '{0} in tokens and {1}{2} in {3} {3|wallet|wallets}',
          <strong className="text-ink">{usd(dashboard.tokenUsdMicros)}</strong>,
          <strong className="text-ink">{bnb(data.nativeTotal)} BNB</strong>,
          data.nativeUsdMicros !== null && ` (${usd(data.nativeUsdMicros)})`,
          dashboard.walletCount,
        )}
        {network.isTest && `. ${tr('Test networks have no USD values.')}`}
        {network.chainId === 56 && dashboard.walletCount > 0 && (
          <span className="block text-[13px]">
            {tr('Tokens listed for {0}/{1} wallets', data.coverage.listed, dashboard.walletCount)}
            {data.coverage.truncated > 0 && tr(', of which {0} {0|has|have} so many tokens that the list may be incomplete', data.coverage.truncated)}
            {data.coverage.listed < dashboard.walletCount && !scan.running && tr('. Click Scan tokens to check the remaining wallets')}.
          </span>
        )}
      </p>
      {scan.warnings.length > 0 && (
        <div className="mb-4 space-y-2">
          {scan.warnings.map((w) => (
            <Notice key={w} tone="info">
              {say(w)}
            </Notice>
          ))}
        </div>
      )}

      <Panel flush>
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
          <Tabs
            value={view}
            onChange={setView}
            options={[
              ['token', tr('By token')],
              ['wallet', tr('By wallet')],
            ]}
          />
          <TextInput className="max-w-80" placeholder={view === 'wallet' ? tr('Search wallet address, label or token') : tr('Search symbol, name or contract')} aria-label={tr('Search tokens')} value={search} onChange={(e) => setSearch(e.target.value)} />
          <select className="field max-w-52" aria-label={tr('Filter tokens')} value={show} onChange={(e) => setShow(e.target.value as typeof show)}>
            <option value="held">{tr('Tokens held')}</option>
            <option value="all">{tr('Include zero balances')}</option>
            <option value="hidden">{tr('Hidden tokens')}</option>
          </select>
          <span className="num ml-auto text-dim">{view === 'token' ? tr('{0} {0|asset|assets}', tokens.length + (showNative ? 1 : 0)) : tr('{0} {0|row|rows}', flat.length)}</span>
        </div>
        {(view === 'token' ? tokens.length === 0 && !showNative : flat.length === 0) ? (
          <Empty icon={Coins} title={tr('No tokens to show')}>
            {dashboard.walletCount === 0 ? tr('Import wallets first.') : tr('Click Scan tokens, or add a token by contract address.')}
          </Empty>
        ) : view === 'token' ? (
          <ByToken key={linked ?? ''} data={data} showNative={showNative} tokens={tokens} labels={labels} openToken={linked} />
        ) : (
          <ByWallet rows={flat} labels={labels} />
        )}
      </Panel>
      {adding && <AddTokenDialog onClose={() => setAdding(false)} />}
    </>
  );
}
