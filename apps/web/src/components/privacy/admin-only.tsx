'use client';

import { ShieldIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import { EmptyState } from '@/components/states/empty-state';
import { PageLoading } from '@/components/states/page-loading';
import { useCurrentUser } from '@/lib/hooks/use-auth';

/** Renders `children` for admins; everyone else sees why the page is empty. */
export function AdminOnly({ what, children }: { what: string; children: ReactNode }) {
  const { data, isPending } = useCurrentUser();
  if (isPending) return <PageLoading />;
  if (data?.user.role !== 'ADMIN') {
    return (
      <EmptyState
        icon={ShieldIcon}
        title={`Only admins can see ${what}`}
        description="Ask an admin in your organisation if you need this information."
      />
    );
  }
  return <>{children}</>;
}
