import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, Clock, ScrollText } from 'lucide-react';
import { useState } from 'react';
import type { TxPurpose, TxStatus } from '../../../shared/types.ts';
import { api } from '../lib/api.ts';
import { bnb, exactUnits, shortUnits, when } from '../lib/format.ts';
import { coin, say, tr } from '../lib/i18n.ts';
import type { UiText } from '../lib/i18n.ts';
import { AddressText, Empty, Loading, Pager, Status, TableFrame } from './ui.tsx';

const PURPOSE: Record<TxPurpose, UiText> = { fund: 'Fund gas', transfer: 'Transfer token', sweep: 'Sweep {coin}' };

function TxStatusText({ status }: { status: TxStatus }) {
  switch (status) {
    case 'success':
      return <Status tone="good">Success</Status>;
    case 'pending':
      return <Status tone="warn" icon={Clock}>Pending</Status>;
    case 'signed':
      return <Status tone="warn" icon={Clock}>{tr('Signed, not broadcast')}</Status>;
    case 'reverted':
      return <Status tone="bad">Failed</Status>;
    case 'rejected':
      return <Status tone="bad">{tr('Rejected')}</Status>;
    case 'dropped':
      return <Status tone="bad">{tr('Replaced')}</Status>;
  }
}

const SIZE = 50;

export function TxTable({ purpose, status, search }: { purpose?: TxPurpose | undefined; status?: TxStatus | undefined; search?: string | undefined }) {
  const [index, setIndex] = useState(0);
  const query = { purpose, status, search, limit: SIZE, offset: index * SIZE };
  const { data } = useQuery({
    queryKey: ['txs', query],
    queryFn: () => api.txs(query),
    refetchInterval: 5000,
    placeholderData: (previous) => previous,
  });
  if (!data) return <Loading />;
  if (data.total === 0) return <Empty icon={ScrollText} title={tr('No transactions yet')} />;
  return (
    <>
      <TableFrame>
        <table className="data-table">
          <thead>
            <tr>
              <th>{tr('Time')}</th>
              <th>{tr('Type')}</th>
              <th>{tr('From')}</th>
              <th>{tr('To')}</th>
              <th className="right">{tr('Amount')}</th>
              <th className="right">{tr('Gas fee ({coin})')}</th>
              <th>{tr('Status')}</th>
              <th>Tx hash</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((t) => (
              <tr key={t.id}>
                <td className="num whitespace-nowrap">{when(t.createdAt)}</td>
                <td className="whitespace-nowrap">{t.purpose === 'transfer' && t.token === null ? tr('Transfer {coin}') : tr(PURPOSE[t.purpose])}</td>
                <td>
                  <AddressText value={t.from} />
                </td>
                <td>
                  <AddressText value={t.to} />
                </td>
                <td className="right" title={exactUnits(t.amount, t.tokenDecimals ?? 18)}>
                  {shortUnits(t.amount, t.tokenDecimals ?? 18)} {t.tokenSymbol ?? coin}
                </td>
                <td className="right">{t.fee ? bnb(t.fee, 8) : '—'}</td>
                <td>
                  <TxStatusText status={t.status} />
                  {t.error && <p className="max-w-64 text-[13px] text-dim">{say(t.error)}</p>}
                </td>
                <td>
                  {t.explorerUrl ? (
                    <a href={t.explorerUrl} target="_blank" rel="noreferrer" title={t.hash} className="inline-flex items-center gap-0.5 font-mono text-[13px] underline hover:text-accent">
                      {t.hash.slice(0, 10)}…{t.hash.slice(-4)}
                      <ArrowUpRight size={12} />
                    </a>
                  ) : (
                    <AddressText value={t.hash} />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableFrame>
      <Pager index={index} size={SIZE} total={data.total} onChange={setIndex} />
    </>
  );
}
