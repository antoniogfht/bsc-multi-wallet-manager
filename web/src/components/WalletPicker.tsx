import { useMemo, useState } from 'react';
import type { Address } from '../../../shared/types.ts';
import { exactUnits, shortUnits } from '../lib/format.ts';
import { rich, tr } from '../lib/i18n.ts';
import { AddressText, Button, Status, TableFrame, Tag, TextInput } from './ui.tsx';

export interface PickRow {
  address: Address;
  label: string;
  balance: string;
  hasKey: boolean;
  isMaster: boolean;
}

/** Source wallet table, used for transfers and for the BNB sweep. */
export function WalletPicker({
  rows,
  selected,
  onChange,
  symbol,
  decimals,
}: {
  rows: PickRow[];
  selected: ReadonlySet<Address>;
  onChange: (next: Set<Address>) => void;
  symbol: string;
  decimals: number;
}) {
  const [filter, setFilter] = useState('');
  const [onlyFunded, setOnlyFunded] = useState(true);
  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return rows.filter(
      (r) =>
        (!onlyFunded || r.balance !== '0') &&
        (q === '' || r.address.toLowerCase().includes(q) || r.label.toLowerCase().includes(q)),
    );
  }, [rows, filter, onlyFunded]);
  const total = rows.reduce((s, r) => (selected.has(r.address) ? s + BigInt(r.balance) : s), 0n);
  const allVisible = visible.length > 0 && visible.every((r) => selected.has(r.address));

  const toggle = (addresses: Address[], on: boolean): void => {
    const next = new Set(selected);
    for (const a of addresses) if (on) next.add(a);
    else next.delete(a);
    onChange(next);
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
        <TextInput className="max-w-64" placeholder={tr('Search address or label')} aria-label={tr('Search wallets')} value={filter} onChange={(e) => setFilter(e.target.value)} />
        <label className="flex items-center gap-2 text-dim">
          <input type="checkbox" checked={onlyFunded} onChange={(e) => setOnlyFunded(e.target.checked)} />
          {tr('Only wallets with {0}', symbol)}
        </label>
        <p className="num ml-auto">
          {rich('Wallets selected: {0}, {1} {2}', <strong>{selected.size}</strong>, shortUnits(total, decimals), symbol)}
        </p>
        {selected.size > 0 && (
          <Button tone="ghost" onClick={() => onChange(new Set())}>
            {tr('Clear selection')}
          </Button>
        )}
      </div>
      <TableFrame>
        <table className="data-table">
          <thead>
            <tr>
              <th className="w-10">
                <input
                  type="checkbox"
                  aria-label={tr('Select all wallets shown')}
                  checked={allVisible}
                  onChange={(e) => toggle(visible.map((r) => r.address), e.target.checked)}
                />
              </th>
              <th>{tr('Wallet')}</th>
              <th className="right">{tr('{0} balance', symbol)}</th>
              <th>Private key</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => (
              <tr key={r.address}>
                <td>
                  <input
                    type="checkbox"
                    aria-label={tr('Select wallet {0}', r.address)}
                    checked={selected.has(r.address)}
                    onChange={(e) => toggle([r.address], e.target.checked)}
                  />
                </td>
                <td>
                  <AddressText value={r.address} />
                  {r.label && <span className="ml-1 text-faint">{r.label}</span>}{' '}
                  {r.isMaster && <Tag title={tr('Gas funding wallet')}>{tr('Master Gas Wallet')}</Tag>}
                </td>
                <td className="right" title={exactUnits(r.balance, decimals)}>
                  {shortUnits(r.balance, decimals)}
                </td>
                <td>{r.hasKey ? <Status tone="good">{tr('Ready')}</Status> : <Status tone="warn">{tr('Key not loaded')}</Status>}</td>
              </tr>
            ))}
            {visible.length === 0 && (
              <tr>
                <td colSpan={4} className="py-8! text-center text-dim">
                  {onlyFunded ? tr('No wallet holds {0}', symbol) : tr('No wallets found')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </TableFrame>
    </>
  );
}
