import type { Metadata } from 'next';

import { CandidateReport } from '@/components/report/candidate-report';

export const metadata: Metadata = { title: 'Candidate report · AI Interviewer' };

export default async function ApplicationReportPage({ params }: PageProps<'/applications/[id]'>) {
  const { id } = await params;
  return <CandidateReport applicationId={id} />;
}
