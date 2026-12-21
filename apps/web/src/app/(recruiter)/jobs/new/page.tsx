import type { Metadata } from 'next';

import { JobWizard } from '@/components/jobs/wizard/job-wizard';

export const metadata: Metadata = { title: 'New job · AI Interviewer' };

export default function NewJobPage() {
  return <JobWizard step="basics" />;
}
