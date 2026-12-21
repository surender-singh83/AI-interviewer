import type { Metadata } from 'next';

import { JobWizard } from '@/components/jobs/wizard/job-wizard';
import { parseStep } from '@/components/jobs/wizard/steps';

export const metadata: Metadata = { title: 'Edit job · AI Interviewer' };

export default async function EditJobPage({ params, searchParams }: PageProps<'/jobs/[id]/edit'>) {
  const [{ id }, { step }] = await Promise.all([params, searchParams]);
  return <JobWizard jobId={id} step={parseStep(typeof step === 'string' ? step : undefined)} />;
}
