import type { Metadata } from 'next';

import { AuthCard } from '@/components/auth/auth-card';
import { InvalidLink } from '@/components/auth/invalid-link';
import { ResetPasswordForm } from '@/components/auth/reset-password-form';

export const metadata: Metadata = {
  title: 'Choose a new password · AI Interviewer',
  robots: { index: false, follow: false },
  // The token is in the URL; never send it to other sites as a referrer.
  referrer: 'no-referrer',
};

export default async function ResetPasswordPage({ searchParams }: PageProps<'/reset-password'>) {
  const { token } = await searchParams;

  return (
    <AuthCard title="Choose a new password">
      {typeof token === 'string' && token ? (
        <ResetPasswordForm token={token} />
      ) : (
        <InvalidLink action={{ href: '/forgot-password', label: 'Request a new link' }} />
      )}
    </AuthCard>
  );
}
