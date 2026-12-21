'use client';

import { MailIcon } from 'lucide-react';
import { toast } from 'sonner';

import { ROLE_LABELS } from '@/components/recruiter/user-menu';
import { EmptyState } from '@/components/states/empty-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useInvites, useRevokeInvite } from '@/lib/hooks/use-team';

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

export function PendingInvites() {
  const { data, isPending, error } = useInvites();
  const revoke = useRevokeInvite();

  if (isPending) return <Skeleton className="h-16 w-full" />;
  if (error) return <p className="text-sm text-destructive">{error.message}</p>;
  if (data.length === 0) {
    return (
      <EmptyState
        icon={MailIcon}
        title="No pending invitations"
        description="Invitations you send appear here until they are accepted."
        className="py-8"
      />
    );
  }

  return (
    <ul className="divide-y rounded-md border">
      {data.map((invite) => (
        <li key={invite.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium">{invite.email}</div>
            <div className="text-xs text-muted-foreground">
              Expires {dateFormat.format(new Date(invite.expiresAt))}
              {invite.invitedBy ? ` · invited by ${invite.invitedBy}` : ''}
            </div>
          </div>
          <Badge variant="secondary">{ROLE_LABELS[invite.role]}</Badge>
          <Button
            variant="ghost"
            size="sm"
            disabled={revoke.isPending}
            onClick={() =>
              revoke.mutate(invite.id, {
                onSuccess: () => toast.success(`Invitation to ${invite.email} revoked`),
                onError: (err) => toast.error(err.message),
              })
            }
          >
            Revoke
          </Button>
        </li>
      ))}
    </ul>
  );
}
