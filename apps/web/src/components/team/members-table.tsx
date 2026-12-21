'use client';

import type { OrgUser, UserRole } from '@aiinterviewer/shared';
import { useState } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { NativeSelect } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useCurrentUser } from '@/lib/hooks/use-auth';
import { useOrgUsers, useUpdateOrgUser } from '@/lib/hooks/use-team';

import { ROLE_OPTIONS } from './invite-form';

const PAGE_SIZE = 20;
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

export function MembersTable() {
  const [page, setPage] = useState(1);
  const { data, isPending, error, isPlaceholderData } = useOrgUsers({ page, pageSize: PAGE_SIZE });
  const { data: session } = useCurrentUser();
  const update = useUpdateOrgUser();
  const [confirming, setConfirming] = useState<OrgUser | null>(null);

  function change(user: OrgUser, patch: { role?: UserRole; status?: OrgUser['status'] }) {
    update.mutate(
      { id: user.id, patch },
      {
        onSuccess: (updated) => {
          if (patch.role) toast.success(`${updated.name} is now ${patch.role.toLowerCase()}`);
          if (patch.status === 'DEACTIVATED') toast.success(`${updated.name} was deactivated`);
          if (patch.status === 'ACTIVE') toast.success(`${updated.name} was reactivated`);
        },
        onError: (err) => toast.error(err.message),
      },
    );
  }

  if (isPending) return <Skeleton className="h-40 w-full" />;
  if (error) return <p className="text-sm text-destructive">{error.message}</p>;

  const pageCount = Math.max(1, Math.ceil(data.meta.total / PAGE_SIZE));

  return (
    <div className="space-y-3">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Member</TableHead>
            <TableHead className="w-40">Role</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="hidden md:table-cell">Last sign-in</TableHead>
            <TableHead className="text-right">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className={isPlaceholderData ? 'opacity-60' : undefined}>
          {data.data.map((user) => {
            const isSelf = user.id === session?.user.id;
            const active = user.status === 'ACTIVE';
            return (
              <TableRow key={user.id}>
                <TableCell className="max-w-56">
                  <div className="truncate font-medium">
                    {user.name}
                    {isSelf && <span className="text-muted-foreground"> (you)</span>}
                  </div>
                  <div className="truncate text-xs text-muted-foreground">{user.email}</div>
                </TableCell>
                <TableCell>
                  <NativeSelect
                    aria-label={`Role for ${user.name}`}
                    value={user.role}
                    disabled={isSelf || update.isPending}
                    title={isSelf ? 'You cannot change your own role' : undefined}
                    onChange={(e) => change(user, { role: e.target.value as UserRole })}
                  >
                    {ROLE_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </NativeSelect>
                </TableCell>
                <TableCell>
                  <Badge variant={active ? 'success' : 'secondary'}>
                    {active ? 'Active' : 'Deactivated'}
                  </Badge>
                </TableCell>
                <TableCell className="hidden text-muted-foreground md:table-cell">
                  {user.lastLoginAt ? dateFormat.format(new Date(user.lastLoginAt)) : 'Never'}
                </TableCell>
                <TableCell className="text-right">
                  {!isSelf &&
                    (active ? (
                      <Button variant="ghost" size="sm" onClick={() => setConfirming(user)}>
                        Deactivate
                      </Button>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={update.isPending}
                        onClick={() => change(user, { status: 'ACTIVE' })}
                      >
                        Reactivate
                      </Button>
                    ))}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>

      {pageCount > 1 && (
        <div className="flex items-center justify-end gap-2 text-sm">
          <span className="text-muted-foreground">
            Page {page} of {pageCount}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}
          >
            Previous
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={page >= pageCount}
            onClick={() => setPage((p) => p + 1)}
          >
            Next
          </Button>
        </div>
      )}

      <Dialog open={confirming !== null} onOpenChange={(open) => !open && setConfirming(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Deactivate {confirming?.name}?</DialogTitle>
            <DialogDescription>
              They are signed out everywhere immediately and can no longer sign in. You can
              reactivate them later.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">Cancel</Button>
            </DialogClose>
            <Button
              variant="destructive"
              onClick={() => {
                if (confirming) change(confirming, { status: 'DEACTIVATED' });
                setConfirming(null);
              }}
            >
              Deactivate
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
