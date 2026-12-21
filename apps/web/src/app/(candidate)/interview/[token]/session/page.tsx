import type { Metadata } from 'next';

import { InterviewSession } from '@/components/interview/session/interview-session';

export const metadata: Metadata = {
  title: 'Live interview · AI Interviewer',
  robots: { index: false, follow: false },
};

// Live interview chat (F09-S10). The candidate cookie set at consent authenticates every call; the
// token is only used to link back to the invitation page and is never rendered.
export default async function InterviewSessionPage({
  params,
}: PageProps<'/interview/[token]/session'>) {
  const { token } = await params;
  return <InterviewSession token={token} />;
}
