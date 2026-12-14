import { ArrowLeft, SearchX } from 'lucide-react';
import { JobPreview } from '../components/JobPreview.tsx';
import { JobView } from '../components/JobView.tsx';
import { Button, Empty, Loading, PageHeader } from '../components/ui.tsx';
import { navigate, useJob } from '../lib/hooks.ts';
import { say, tr } from '../lib/i18n.ts';

export function JobPage({ id }: { id: string }) {
  const { data: job, error } = useJob(id);
  if (!job) return error ? <Empty icon={SearchX} title={say(error.message)} /> : <Loading />;
  const title = job.kind === 'sweep' ? tr('Sweep BNB') : tr('Transfer {0}', job.token?.symbol ?? 'BNB');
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
