import type { Metadata } from 'next';

import { ScoreDistributionReport } from '@/components/privacy/score-distribution';

export const metadata: Metadata = { title: 'Score insights · AI Interviewer' };

export default function Page() {
  return <ScoreDistributionReport />;
}
