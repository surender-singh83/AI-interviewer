'use client';

import { ShieldIcon } from 'lucide-react';

import { EmptyState } from '@/components/states/empty-state';
import { PageLoading } from '@/components/states/page-loading';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useCurrentUser } from '@/lib/hooks/use-auth';

import { InviteForm } from './invite-form';
import { MembersTable } from './members-table';
import { PendingInvites } from './pending-invites';

export function TeamSettings() {
  const { data, isPending } = useCurrentUser();

  if (isPending) return <PageLoading />;
  if (data?.user.role !== 'ADMIN') {
    return (
      <EmptyState
        icon={ShieldIcon}
        title="Only admins can manage the team"
        description="Ask an admin in your organisation to change roles or invite people."
      />
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Team</h1>
        <p className="text-sm text-muted-foreground">
          Invite teammates to {data.org.name} and manage their access.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Invite a teammate</CardTitle>
          <CardDescription>
            Admins manage the team, recruiters run interviews, viewers can only read results.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <InviteForm />
          <PendingInvites />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Members</CardTitle>
          <CardDescription>
            Role changes apply immediately. Deactivated members are signed out everywhere.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <MembersTable />
        </CardContent>
      </Card>
    </div>
  );
}
