import type { Metadata } from 'next';

import { JobPipeline } from '@/components/candidates/job-pipeline';

export const metadata: Metadata = { title: 'Candidates · AI Interviewer' };

export default async function JobCandidatesPage({ params }: PageProps<'/jobs/[id]/candidates'>) {
  const { id } = await params;
  return <JobPipeline jobId={id} />;
}
