'use client';

import {
  APPLICATION_STATUS_TRANSITIONS,
  APPLICATION_STATUSES,
  INVITABLE_APPLICATION_STATUSES,
  type Application,
  type ApplicationStatus,
} from '@aiinterviewer/shared';
import { MailIcon, MoreHorizontalIcon, SearchIcon, UsersIcon } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { EmptyState } from '@/components/states/empty-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  APPLICATION_STATUS_BADGE,
  APPLICATION_STATUS_LABELS,
  candidateName,
  INVITE_STATE_LABELS,
} from '@/lib/candidates/labels';
import {
  useApplications,
  useCanManageCandidates,
  useChangeApplicationStatus,
  useRevokeInvite,
  useSendInvite,
} from '@/lib/hooks/use-candidates';
import { useJob } from '@/lib/hooks/use-jobs';
import { useTemplates } from '@/lib/hooks/use-templates';
import { cn } from '@/lib/utils';

import { AddCandidateDialog } from './add-candidate-dialog';
import { CandidateDrawer } from './candidate-drawer';
import { ImportCsvDialog } from './import-csv-dialog';

const PAGE_SIZE = 25;
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

const canInvite = (a: Application) => INVITABLE_APPLICATION_STATUSES.includes(a.status);

/** Job → Candidates tab (F06-S8): the pipeline, adding/importing candidates and invites. */
export function JobPipeline({ jobId }: { jobId: string }) {
  const { data: job } = useJob(jobId);
  const canManage = useCanManageCandidates();
  const [status, setStatus] = useState<ApplicationStatus | undefined>();
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [detailId, setDetailId] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const { data, isPending, error, isPlaceholderData } = useApplications(jobId, {
    page,
    pageSize: PAGE_SIZE,
    status,
    search: search || undefined,
  });
  const invites = useSendInvite();
  const revoke = useRevokeInvite();
  const changeStatus = useChangeApplicationStatus();

  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const { data: versions } = useTemplates(jobId);
  const jobOpen = job?.status === 'OPEN';
  // F08-S11: invites need an approved interview template (the API enforces it too).
  const templateApproved = versions?.some((v) => v.status === 'APPROVED') ?? false;
  const invitesEnabled = jobOpen && templateApproved;
  const archived = job?.status === 'ARCHIVED';
  const rows = data?.data ?? [];
  const selectedRows = rows.filter((a) => selected.has(a.id));
  const invitableSelected = selectedRows.filter(canInvite);

  function toggle(id: string, on: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  /** Sends invites one by one and reports a single summary. */
  async function sendInvites(apps: Application[]) {
    setSending(true);
    const results = await Promise.allSettled(apps.map((a) => invites.send(a.id)));
    setSending(false);
    invites.refresh();
    setSelected(new Set());
    const failed = results.filter((r) => r.status === 'rejected');
    const ok = results.length - failed.length;
    if (ok > 0) toast.success(`${ok} invite${ok === 1 ? '' : 's'} sent.`);
    if (failed.length > 0) {
      const reason = (failed[0] as PromiseRejectedResult).reason as Error;
      toast.error(
        `${failed.length} invite${failed.length === 1 ? '' : 's'} failed: ${reason.message}`,
      );
    }
  }

  const pageCount = data ? Math.max(1, Math.ceil(data.meta.total / PAGE_SIZE)) : 1;
  const filtered = !!status || !!search;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Candidates</h2>
          <p className="text-sm text-muted-foreground">
            {jobOpen && templateApproved ? (
              'Add candidates and send them a personal interview link.'
            ) : jobOpen && versions ? (
              <>
                You can add candidates now. Approve an{' '}
                <Link href={`/jobs/${jobId}/template`} className="underline underline-offset-2">
                  interview template
                </Link>{' '}
                to send interview invites.
              </>
            ) : jobOpen ? (
              'Add candidates and send them a personal interview link.'
            ) : archived ? (
              'This job is archived. Unarchive it to add candidates.'
            ) : (
              'You can add candidates now. Open the job to send interview invites.'
            )}
          </p>
        </div>
        {canManage && (
          <div className="flex flex-wrap gap-2">
            {selected.size > 0 && (
              <Button
                variant="secondary"
                disabled={!invitesEnabled || invitableSelected.length === 0 || sending}
                onClick={() => void sendInvites(invitableSelected)}
              >
                <MailIcon />
                {sending ? 'Sending…' : `Send invites (${invitableSelected.length})`}
              </Button>
            )}
            <ImportCsvDialog jobId={jobId} disabled={archived} />
            <AddCandidateDialog jobId={jobId} disabled={archived} />
          </div>
        )}
      </div>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div role="tablist" aria-label="Filter by status" className="flex flex-wrap gap-1">
          {[undefined, ...APPLICATION_STATUSES].map((value) => (
            <button
              key={value ?? 'ALL'}
              type="button"
              role="tab"
              aria-selected={status === value}
              onClick={() => {
                setStatus(value);
                setPage(1);
              }}
              className={cn(
                'rounded-md px-2.5 py-1 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground',
                status === value && 'bg-accent text-accent-foreground',
              )}
            >
              {value ? APPLICATION_STATUS_LABELS[value] : 'All'}
            </button>
          ))}
        </div>
        <div className="relative lg:w-72">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            aria-label="Search candidates"
            placeholder="Search name or email"
            className="pl-8"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
        </div>
      </div>

      {isPending ? (
        <Skeleton className="h-48 w-full" />
      ) : error ? (
        <p className="text-sm text-destructive">{error.message}</p>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={UsersIcon}
          title={filtered ? 'No candidates match these filters' : 'No candidates yet'}
          description={
            filtered
              ? 'Try another status or search term.'
              : canManage
                ? 'Add a candidate or import a CSV file to build this job’s pipeline.'
                : 'Recruiters have not added candidates to this job yet.'
          }
        />
      ) : (
        <Card className="py-2">
          <CardContent className={cn('px-2', isPlaceholderData && 'opacity-60')}>
            <Table>
              <TableHeader>
                <TableRow>
                  {canManage && (
                    <TableHead className="w-8">
                      <input
                        type="checkbox"
                        aria-label="Select all on this page"
                        className="size-4 accent-primary"
                        checked={rows.length > 0 && rows.every((a) => selected.has(a.id))}
                        onChange={(e) =>
                          setSelected(e.target.checked ? new Set(rows.map((a) => a.id)) : new Set())
                        }
                      />
                    </TableHead>
                  )}
                  <TableHead>Candidate</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="hidden md:table-cell">Invite</TableHead>
                  <TableHead className="hidden sm:table-cell">Added</TableHead>
                  {canManage && (
                    <TableHead className="w-10">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((app) => {
                  const name = candidateName(app.candidate);
                  const allowed = APPLICATION_STATUS_TRANSITIONS[app.status];
                  const hasLiveInvite =
                    (app.status === 'INVITED' || app.status === 'EXPIRED') && app.invite !== null;
                  return (
                    <TableRow
                      key={app.id}
                      data-state={selected.has(app.id) ? 'selected' : undefined}
                    >
                      {canManage && (
                        <TableCell>
                          <input
                            type="checkbox"
                            aria-label={`Select ${name}`}
                            className="size-4 accent-primary"
                            checked={selected.has(app.id)}
                            onChange={(e) => toggle(app.id, e.target.checked)}
                          />
                        </TableCell>
                      )}
                      <TableCell className="max-w-64">
                        {canManage ? (
                          <button
                            type="button"
                            className="block max-w-full truncate text-left font-medium hover:underline"
                            onClick={() => setDetailId(app.candidate.id)}
                          >
                            {name}
                          </button>
                        ) : (
                          <div className="truncate font-medium">{name}</div>
                        )}
                        <div className="truncate text-xs text-muted-foreground">
                          {app.candidate.email}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant={APPLICATION_STATUS_BADGE[app.status]}>
                          {APPLICATION_STATUS_LABELS[app.status]}
                        </Badge>
                        {app.consentedAt && (
                          <div className="mt-1 text-xs text-muted-foreground">Consented</div>
                        )}
                      </TableCell>
                      <TableCell className="hidden text-sm text-muted-foreground md:table-cell">
                        {app.invite ? (
                          <>
                            <span className="text-foreground">
                              {INVITE_STATE_LABELS[app.invite.state]}
                            </span>
                            {app.invite.sentAt &&
                              ` · sent ${dateFormat.format(new Date(app.invite.sentAt))}`}
                            {app.invite.state === 'ACTIVE' &&
                              ` · expires ${dateFormat.format(new Date(app.invite.expiresAt))}`}
                          </>
                        ) : (
                          '—'
                        )}
                      </TableCell>
                      <TableCell className="hidden text-muted-foreground sm:table-cell">
                        {dateFormat.format(new Date(app.createdAt))}
                      </TableCell>
                      {canManage && (
                        <TableCell>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label={`Actions for ${name}`}
                              >
                                <MoreHorizontalIcon />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onSelect={() => setDetailId(app.candidate.id)}>
                                View details
                              </DropdownMenuItem>
                              {canInvite(app) && (
                                <DropdownMenuItem
                                  disabled={!invitesEnabled || sending}
                                  onSelect={() => void sendInvites([app])}
                                >
                                  {app.status === 'INVITED' ? 'Resend invite' : 'Send invite'}
                                </DropdownMenuItem>
                              )}
                              {hasLiveInvite && (
                                <DropdownMenuItem
                                  onSelect={() =>
                                    revoke.mutate(app.id, {
                                      onSuccess: () => toast.success(`Invite for ${name} revoked.`),
                                      onError: (err) => toast.error(err.message),
                                    })
                                  }
                                >
                                  Revoke invite
                                </DropdownMenuItem>
                              )}
                              {allowed.length > 0 && <DropdownMenuSeparator />}
                              {allowed.map((to) => (
                                <DropdownMenuItem
                                  key={to}
                                  variant={to === 'REJECTED' ? 'destructive' : 'default'}
                                  onSelect={() =>
                                    changeStatus.mutate(
                                      { id: app.id, status: to },
                                      {
                                        onSuccess: () =>
                                          toast.success(
                                            `${name}: ${APPLICATION_STATUS_LABELS[to].toLowerCase()}.`,
                                          ),
                                        onError: (err) => toast.error(err.message),
                                      },
                                    )
                                  }
                                >
                                  {to === 'REJECTED' ? 'Reject' : 'Advance'}
                                </DropdownMenuItem>
                              ))}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      )}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {data && pageCount > 1 && (
        <div className="flex items-center justify-end gap-2 text-sm">
          <span className="text-muted-foreground">
            Page {page} of {pageCount} · {data.meta.total} candidates
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
          >
            Previous
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={page >= pageCount}
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </div>
      )}

      <CandidateDrawer candidateId={detailId} onClose={() => setDetailId(null)} />
    </div>
  );
}
