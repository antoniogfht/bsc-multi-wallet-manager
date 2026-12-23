import { Download, History } from 'lucide-react';
import { useState } from 'react';
import type { TxPurpose, TxStatus } from '../../../shared/types.ts';
import { JobsTable } from '../components/JobsTable.tsx';
import { TxTable } from '../components/TxTable.tsx';
import { Button, Empty, Loading, PageHeader, Panel, Tabs, TextInput } from '../components/ui.tsx';
import { downloadExport } from '../lib/api.ts';
import { useAction, useJobs, useRoute } from '../lib/hooks.ts';
import { tr } from '../lib/i18n.ts';

export function HistoryPage() {
  const { query } = useRoute();
  const { data: jobs } = useJobs();
  const { busy, run } = useAction();
  const [tab, setTab] = useState<'jobs' | 'txs'>(query.get('tab') === 'txs' ? 'txs' : 'jobs');
  const [purpose, setPurpose] = useState('');
  const [status, setStatus] = useState(query.get('status') ?? '');
  const [search, setSearch] = useState('');

  return (
    <>
      <PageHeader title={tr('Transaction history')}>
        <Button icon={Download} busy={busy} onClick={() => void run(() => downloadExport('transactions.csv'), tr('Exported transactions.csv'))}>
          {tr('Export CSV')}
        </Button>
      </PageHeader>
      <Panel flush>
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
          <Tabs
            value={tab}
            onChange={setTab}
            options={[
              ['jobs', tr('By batch')],
              ['txs', tr('Single transactions')],
            ]}
          />
          {tab === 'txs' && (
            <>
              <TextInput className="max-w-80" placeholder={tr('Search address, hash or token')} aria-label={tr('Search transactions')} value={search} onChange={(e) => setSearch(e.target.value)} />
              <select className="field max-w-44" aria-label={tr('Transaction type')} value={purpose} onChange={(e) => setPurpose(e.target.value)}>
                <option value="">{tr('All types')}</option>
                <option value="transfer">{tr('Transfer token, {coin}')}</option>
                <option value="fund">{tr('Fund gas')}</option>
                <option value="sweep">{tr('Sweep {coin}')}</option>
              </select>
              <select className="field max-w-44" aria-label={tr('Status')} value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="">{tr('All statuses')}</option>
                <option value="success">Success</option>
                <option value="pending">Pending</option>
                <option value="reverted">Failed</option>
                <option value="rejected">{tr('Rejected')}</option>
                <option value="dropped">{tr('Replaced')}</option>
              </select>
            </>
          )}
        </div>
        {tab === 'txs' ? (
          <TxTable
            key={`${purpose}|${status}|${search}`}
            purpose={(purpose || undefined) as TxPurpose | undefined}
            status={(status || undefined) as TxStatus | undefined}
            search={search || undefined}
          />
        ) : !jobs ? (
          <Loading />
        ) : jobs.length === 0 ? (
          <Empty icon={History} title={tr('No batches yet')} />
        ) : (
          <JobsTable jobs={jobs} />
        )}
      </Panel>
    </>
  );
}
