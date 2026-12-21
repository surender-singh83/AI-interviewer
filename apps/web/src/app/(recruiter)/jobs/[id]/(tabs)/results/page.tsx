import type { Metadata } from 'next';

import { JobResults } from '@/components/results/job-results';

export const metadata: Metadata = { title: 'Results · AI Interviewer' };

export default async function JobResultsPage({ params }: PageProps<'/jobs/[id]/results'>) {
  const { id } = await params;
  return <JobResults jobId={id} />;
}
