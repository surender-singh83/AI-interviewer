import type { Metadata } from 'next';

import { InterviewLanding } from '@/components/interview/interview-landing';

export const metadata: Metadata = {
  title: 'Interview · AI Interviewer',
  // Invite links are personal; keep them out of search engines.
  robots: { index: false, follow: false },
};

// Token-gated landing page (F06-S10). The token goes to the API only; it is never rendered or
// logged. The live chat itself arrives in F09.
export default async function InterviewPage({ params }: PageProps<'/interview/[token]'>) {
  const { token } = await params;
  return <InterviewLanding token={token} />;
}
