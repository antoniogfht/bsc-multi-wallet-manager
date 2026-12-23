import type { JobSummary } from '../../../shared/types.ts';
import { exactUnits, shortUnits, when } from '../lib/format.ts';
import { coin, tr } from '../lib/i18n.ts';
import { JobStatusText } from './JobView.tsx';
import { AddressText, TableFrame } from './ui.tsx';

export function JobsTable({ jobs }: { jobs: JobSummary[] }) {
  return (
    <TableFrame>
      <table className="data-table">
        <thead>
          <tr>
            <th>{tr('Time')}</th>
            <th>{tr('Action')}</th>
            <th className="right">{tr('Planned')}</th>
            <th>{tr('Destination wallet')}</th>
            <th className="right">{tr('Wallets done')}</th>
            <th>{tr('Status')}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {jobs.map((j) => {
            const decimals = j.token?.decimals ?? 18;
            return (
              <tr key={j.id}>
                <td className="num whitespace-nowrap">{when(j.createdAt)}</td>
                <td className="whitespace-nowrap">{j.kind === 'sweep' ? tr('Sweep {coin}') : tr('Transfer {0}', j.token?.symbol ?? coin)}</td>
                <td className="right" title={exactUnits(j.totalAmount, decimals)}>
                  {shortUnits(j.totalAmount, decimals, 4)}
                </td>
                <td>
                  <AddressText value={j.destination} />
                </td>
                <td className="right">
                  {j.totals.completed}/{j.totals.eligible}
                </td>
                <td>
                  <JobStatusText status={j.status} />
                </td>
                <td className="right whitespace-nowrap">
                  <a href={`#/jobs/${j.id}`} className="underline hover:text-accent">
                    {tr('Details')}
                  </a>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableFrame>
  );
}
