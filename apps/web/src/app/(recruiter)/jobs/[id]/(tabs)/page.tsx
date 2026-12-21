import type { Metadata } from 'next';

import { JobOverview } from '@/components/jobs/job-overview';

export const metadata: Metadata = { title: 'Job · AI Interviewer' };

export default async function JobOverviewPage({ params }: PageProps<'/jobs/[id]'>) {
  const { id } = await params;
  return <JobOverview jobId={id} />;
}
