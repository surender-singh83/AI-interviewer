import type { Metadata } from 'next';
import Link from 'next/link';

import { AuthCard } from '@/components/auth/auth-card';
import { LoginForm } from '@/components/auth/login-form';

export const metadata: Metadata = { title: 'Sign in · AI Interviewer' };

export default async function LoginPage({ searchParams }: PageProps<'/login'>) {
  const { next } = await searchParams;

  return (
    <AuthCard
      title="Sign in"
      description="Welcome back. Sign in to your recruiting workspace."
      footer={
        <>
          New to AI Interviewer?{' '}
          <Link href="/signup" className="font-medium text-foreground hover:underline">
            Create an account
          </Link>
        </>
      }
    >
      <LoginForm next={typeof next === 'string' ? next : undefined} />
    </AuthCard>
  );
}
