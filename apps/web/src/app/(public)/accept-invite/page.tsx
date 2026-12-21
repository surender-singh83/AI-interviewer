import type { Metadata } from 'next';

import { AcceptInviteForm } from '@/components/auth/accept-invite-form';
import { AuthCard } from '@/components/auth/auth-card';
import { InvalidLink } from '@/components/auth/invalid-link';

export const metadata: Metadata = {
  title: 'Join your team · AI Interviewer',
  robots: { index: false, follow: false },
  // The token is in the URL; never send it to other sites as a referrer.
  referrer: 'no-referrer',
};

export default async function AcceptInvitePage({ searchParams }: PageProps<'/accept-invite'>) {
  const { token } = await searchParams;

  return (
    <AuthCard
      title="Join your team"
      description="You've been invited to AI Interviewer. Set your name and a password to get started."
    >
      {typeof token === 'string' && token ? (
        <AcceptInviteForm token={token} />
      ) : (
        <InvalidLink action={{ href: '/login', label: 'Go to sign in' }} />
      )}
    </AuthCard>
  );
}
