import type { Metadata } from 'next';
import { Suspense } from 'react';

import { JobsList } from '@/components/jobs/jobs-list';
import { PageLoading } from '@/components/states/page-loading';

export const metadata: Metadata = { title: 'Jobs · AI Interviewer' };

export default function JobsPage() {
  // JobsList reads the URL's search params, which needs a Suspense boundary in Next.js.
  return (
    <Suspense fallback={<PageLoading />}>
      <JobsList />
    </Suspense>
  );
}
