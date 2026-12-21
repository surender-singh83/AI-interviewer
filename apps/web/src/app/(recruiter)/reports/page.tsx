import type { Metadata } from 'next';

import { ReviewQueueTable } from '@/components/reports/review-queue';

export const metadata: Metadata = { title: 'Reports · AI Interviewer' };

export default function ReportsPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Reports</h1>
        <p className="text-sm text-muted-foreground">
          Interviewed candidates waiting for a decision, longest waiting first. Open a report to
          read the transcript, scores and evidence.
        </p>
      </div>
      <ReviewQueueTable />
    </div>
  );
}
