import type { Metadata } from 'next';

import { CandidatesList } from '@/components/candidates/candidates-list';

export const metadata: Metadata = { title: 'Candidates · AI Interviewer' };

export default function CandidatesPage() {
  return <CandidatesList />;
}
