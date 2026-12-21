'use client';

import {
  AUDIT_ACTIONS,
  AUDIT_RESOURCE_TYPES,
  type AuditAction,
  type AuditResourceType,
  type ListAuditLogsQuery,
} from '@aiinterviewer/shared';
import { FilterXIcon, ScrollTextIcon } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

import { EmptyState } from '@/components/states/empty-state';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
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
import { usePrivacyAuditLogs } from '@/lib/hooks/use-privacy';
import { useOrgUsers } from '@/lib/hooks/use-team';
import {
  AUDIT_ACTION_LABELS,
  AUDIT_RESOURCE_LABELS,
  auditActor,
  auditDetails,
  auditResourceHref,
  dayEnd,
  dayStart,
} from '@/lib/privacy/labels';
import { cn } from '@/lib/utils';

import { AdminOnly } from './admin-only';

const PAGE_SIZE = 25;
const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Filters {
  actorId: string;
  action: '' | AuditAction;
  resourceType: '' | AuditResourceType;
  resourceId: string;
  from: string;
  to: string;
}
const NO_FILTERS: Filters = {
  actorId: '',
  action: '',
  resourceType: '',
  resourceId: '',
  from: '',
  to: '',
};

/** F12-S5 — who viewed or changed candidate data, filterable by person, action, record and date. */
export function AuditLogViewer() {
  return (
    <AdminOnly what="the audit log">
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold">Audit log</h1>
          <p className="text-sm text-muted-foreground">
            Every view, change, export and deletion of candidate data, newest first. Entries cannot
            be edited or removed.
          </p>
        </div>
        <AuditLogCard />
      </div>
    </AdminOnly>
  );
}

function AuditLogCard() {
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [page, setPage] = useState(1);
  const users = useOrgUsers({ page: 1, pageSize: 100 });
  const resourceIdValid = filters.resourceId === '' || UUID.test(filters.resourceId.trim());
  const query: ListAuditLogsQuery = {
    page,
    pageSize: PAGE_SIZE,
    ...(filters.actorId ? { actorId: filters.actorId } : {}),
    ...(filters.action ? { action: filters.action } : {}),
    ...(filters.resourceType ? { resourceType: filters.resourceType } : {}),
    ...(filters.resourceId && resourceIdValid ? { resourceId: filters.resourceId.trim() } : {}),
    ...(filters.from ? { from: dayStart(filters.from) } : {}),
    ...(filters.to ? { to: dayEnd(filters.to) } : {}),
  };
  const logs = usePrivacyAuditLogs(query);
  const set = (patch: Partial<Filters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    setPage(1);
  };
  const filtered = JSON.stringify(filters) !== JSON.stringify(NO_FILTERS);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Entries</CardTitle>
        <CardDescription>Filter by team member, action, record or date.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="audit-actor">Team member</Label>
            <NativeSelect
              id="audit-actor"
              value={filters.actorId}
              onChange={(e) => set({ actorId: e.target.value })}
            >
              <option value="">Everyone</option>
              {users.data?.data.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="audit-action">Action</Label>
            <NativeSelect
              id="audit-action"
              value={filters.action}
              onChange={(e) => set({ action: e.target.value as Filters['action'] })}
            >
              <option value="">All actions</option>
              {AUDIT_ACTIONS.map((a) => (
                <option key={a} value={a}>
                  {AUDIT_ACTION_LABELS[a]}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="audit-resource-type">Record type</Label>
            <NativeSelect
              id="audit-resource-type"
              value={filters.resourceType}
              onChange={(e) => set({ resourceType: e.target.value as Filters['resourceType'] })}
            >
              <option value="">All records</option>
              {AUDIT_RESOURCE_TYPES.map((r) => (
                <option key={r} value={r}>
                  {AUDIT_RESOURCE_LABELS[r]}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="audit-resource-id">Record id</Label>
            <Input
              id="audit-resource-id"
              value={filters.resourceId}
              placeholder="Paste an id"
              aria-invalid={!resourceIdValid}
              aria-describedby={resourceIdValid ? undefined : 'audit-resource-id-error'}
              onChange={(e) => set({ resourceId: e.target.value })}
            />
            {!resourceIdValid && (
              <p id="audit-resource-id-error" className="text-xs text-destructive">
                Enter a full id (a UUID).
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="audit-from">From</Label>
            <Input
              id="audit-from"
              type="date"
              value={filters.from}
              onChange={(e) => set({ from: e.target.value })}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="audit-to">To</Label>
            <Input
              id="audit-to"
              type="date"
              value={filters.to}
              onChange={(e) => set({ to: e.target.value })}
            />
          </div>
        </div>
        {filtered && (
          <Button variant="ghost" size="sm" onClick={() => set(NO_FILTERS)}>
            <FilterXIcon /> Clear filters
          </Button>
        )}

        {logs.isPending ? (
          <Skeleton className="h-60 w-full" />
        ) : logs.error ? (
          <p className="text-sm text-destructive">{logs.error.message}</p>
        ) : logs.data.data.length === 0 ? (
          <EmptyState
            icon={ScrollTextIcon}
            title={filtered ? 'No entries match these filters' : 'Nothing recorded yet'}
            description="Views and changes of candidate data appear here as they happen."
          />
        ) : (
          <>
            <Table
              className={cn(logs.isPlaceholderData && 'opacity-60')}
              data-testid="audit-log-table"
            >
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Who</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>Record</TableHead>
                  <TableHead className="hidden lg:table-cell">Details</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {logs.data.data.map((entry) => {
                  const href = auditResourceHref(entry);
                  return (
                    <TableRow key={entry.id}>
                      <TableCell className="whitespace-nowrap">
                        {timeFormat.format(new Date(entry.createdAt))}
                      </TableCell>
                      <TableCell>
                        {entry.actorId && entry.actorType === 'USER' ? (
                          <button
                            type="button"
                            className="text-left hover:underline"
                            title="Show only this person"
                            onClick={() => set({ actorId: entry.actorId! })}
                          >
                            {auditActor(entry)}
                          </button>
                        ) : (
                          auditActor(entry)
                        )}
                      </TableCell>
                      <TableCell>{AUDIT_ACTION_LABELS[entry.action]}</TableCell>
                      <TableCell className="text-sm">
                        <span className="text-muted-foreground">
                          {AUDIT_RESOURCE_LABELS[entry.resourceType]}
                        </span>{' '}
                        {entry.resourceId && (
                          <>
                            {href ? (
                              <Link href={href} className="font-mono text-xs hover:underline">
                                {entry.resourceId.slice(0, 8)}
                              </Link>
                            ) : (
                              <span className="font-mono text-xs">
                                {entry.resourceId.slice(0, 8)}
                              </span>
                            )}{' '}
                            <button
                              type="button"
                              className="text-xs text-muted-foreground hover:underline"
                              onClick={() =>
                                set({
                                  resourceId: entry.resourceId!,
                                  resourceType: entry.resourceType,
                                })
                              }
                            >
                              history
                            </button>
                          </>
                        )}
                      </TableCell>
                      <TableCell className="hidden text-xs text-muted-foreground lg:table-cell">
                        {auditDetails(entry.metadata)}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            <Pager
              page={page}
              pageCount={Math.max(1, Math.ceil(logs.data.meta.total / PAGE_SIZE))}
              total={logs.data.meta.total}
              onPage={setPage}
            />
          </>
        )}
      </CardContent>
    </Card>
  );
}

export function Pager({
  page,
  pageCount,
  total,
  onPage,
}: {
  page: number;
  pageCount: number;
  total: number;
  onPage: (page: number) => void;
}) {
  return (
    <div className="flex items-center justify-between text-sm text-muted-foreground">
      <span>
        {total} entr{total === 1 ? 'y' : 'ies'} · page {page} of {pageCount}
      </span>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Previous
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={page >= pageCount}
          onClick={() => onPage(page + 1)}
        >
          Next
        </Button>
      </div>
    </div>
  );
}
