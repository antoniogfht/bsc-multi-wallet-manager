import { ArrowLeft, SearchX } from 'lucide-react';
import { JobPreview } from '../components/JobPreview.tsx';
import { JobView } from '../components/JobView.tsx';
import { Button, Empty, Loading, Notice, PageHeader } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { navigate, useAction, useJob, useReadyState } from '../lib/hooks.ts';
import { coin, say, tr } from '../lib/i18n.ts';

export function JobPage({ id }: { id: string }) {
  const { data: job, error } = useJob(id);
  const { networks, network } = useReadyState();
  const { busy, run } = useAction();
  if (!job) return error ? <Empty icon={SearchX} title={say(error.message)} /> : <Loading />;
  const title = job.kind === 'sweep' ? tr('Sweep {coin}') : tr('Transfer {0}', job.token?.symbol ?? coin);
  // Prices, limits and the coin on this page belong to the selected network, so a batch of another one is not shown.
  const other = job.chainId === network.chainId ? null : networks.find((n) => n.chainId === job.chainId);
  if (other) {
    return (
      <Notice
        tone="info"
        title={tr('This batch belongs to {0}', say(other.name))}
        actions={
          <Button busy={busy} onClick={() => void run(() => api.selectNetwork(other.chainId), tr('Network changed'))}>
            {tr('Switch to {0}', say(other.name))}
          </Button>
        }
      >
        {tr('Select that network to see and continue it.')}
      </Notice>
    );
  }
  return (
    <>
      <PageHeader title={title}>
        <Button icon={ArrowLeft} onClick={() => navigate('history')}>
          {tr('History')}
        </Button>
      </PageHeader>
      {job.status === 'draft' ? <JobPreview job={job} onBack={() => navigate('transfer')} /> : <JobView job={job} />}
    </>
  );
}
