import type { ReactNode } from 'react';

import { JobHeader } from '@/components/jobs/job-header';

// Shared header + tabs for /jobs/[id] and its tab routes (template, candidates, results).
// The edit wizard (/jobs/[id]/edit) sits outside this route group, so it gets no tabs.
export default async function JobLayout({ params, children }: LayoutProps<'/jobs/[id]'>) {
  const { id } = await params;
  return <JobLayoutShell jobId={id}>{children}</JobLayoutShell>;
}

function JobLayoutShell({ jobId, children }: { jobId: string; children: ReactNode }) {
  return (
    <div className="space-y-6">
      <JobHeader jobId={jobId} />
      {children}
    </div>
  );
}
