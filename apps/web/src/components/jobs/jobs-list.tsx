'use client';

import { JOB_STATUSES, type JobStatus } from '@aiinterviewer/shared';
import { BriefcaseIcon, PlusIcon, SearchIcon } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';

import { EmptyState } from '@/components/states/empty-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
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
import { useCanEditJobs, useJobs } from '@/lib/hooks/use-jobs';
import {
  EMPLOYMENT_TYPE_LABELS,
  JOB_STATUS_BADGE,
  JOB_STATUS_LABELS,
  SENIORITY_LABELS,
} from '@/lib/jobs/labels';
import { cn } from '@/lib/utils';

const PAGE_SIZE = 20;
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

function parseStatus(value: string | null): JobStatus | undefined {
  return JOB_STATUSES.find((s) => s === value);
}

/** Jobs list (F05-S7). Status, search and page live in the URL so views are shareable. */
export function JobsList() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const status = parseStatus(params.get('status'));
  const search = params.get('q') ?? '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const canEdit = useCanEditJobs();

  const [searchInput, setSearchInput] = useState(search);
  const { data, isPending, error, isPlaceholderData } = useJobs({
    page,
    pageSize: PAGE_SIZE,
    status,
    search: search || undefined,
  });

  function setParams(next: { status?: JobStatus | null; q?: string; page?: number }) {
    // Start from the live URL, not the render-time `params`: the debounced search can fire
    // after another filter changed, and a stale copy would undo that change.
    const sp = new URLSearchParams(window.location.search);
    if (next.status !== undefined) {
      if (next.status) sp.set('status', next.status);
      else sp.delete('status');
    }
    if (next.q !== undefined) {
      if (next.q) sp.set('q', next.q);
      else sp.delete('q');
    }
    if (next.page && next.page > 1) sp.set('page', String(next.page));
    else sp.delete('page');
    const qs = sp.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  // Debounce typing into the URL (and therefore the API).
  useEffect(() => {
    if (searchInput.trim() === search) return;
    const t = setTimeout(() => setParams({ q: searchInput.trim(), page: 1 }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only react to the input
  }, [searchInput]);

  const tabs: { value: JobStatus | null; label: string }[] = [
    { value: null, label: 'All' },
    ...JOB_STATUSES.map((s) => ({ value: s, label: JOB_STATUS_LABELS[s] })),
  ];
  const pageCount = data ? Math.max(1, Math.ceil(data.meta.total / PAGE_SIZE)) : 1;
  const filtered = !!status || !!search;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Jobs</h1>
          <p className="text-sm text-muted-foreground">
            Roles you are hiring for. Each job drives its own AI interview.
          </p>
        </div>
        {canEdit && (
          <Button asChild>
            <Link href="/jobs/new">
              <PlusIcon />
              New job
            </Link>
          </Button>
        )}
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div role="tablist" aria-label="Filter by status" className="flex flex-wrap gap-1">
          {tabs.map((tab) => {
            const active = (status ?? null) === tab.value;
            return (
              <button
                key={tab.label}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setParams({ status: tab.value, page: 1 })}
                className={cn(
                  'rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground',
                  active && 'bg-accent text-accent-foreground',
                )}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
        <div className="relative sm:w-72">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            aria-label="Search jobs"
            placeholder="Search title, department, location"
            className="pl-8"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
        </div>
      </div>

      {isPending ? (
        <Skeleton className="h-64 w-full" />
      ) : error ? (
        <p className="text-sm text-destructive">{error.message}</p>
      ) : data.data.length === 0 ? (
        <EmptyState
          icon={BriefcaseIcon}
          title={filtered ? 'No jobs match these filters' : 'No jobs yet'}
          description={
            filtered
              ? 'Try another status or search term.'
              : 'Create your first job to start building an AI interview for it.'
          }
          action={
            filtered ? (
              <Button
                variant="outline"
                onClick={() => {
                  setSearchInput('');
                  setParams({ status: null, q: '', page: 1 });
                }}
              >
                Clear filters
              </Button>
            ) : canEdit ? (
              <Button asChild>
                <Link href="/jobs/new">Create job</Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <Card className="py-2">
          <CardContent className={cn('px-2', isPlaceholderData && 'opacity-60')}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Job</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="hidden md:table-cell">Seniority</TableHead>
                  <TableHead className="hidden lg:table-cell">Skills</TableHead>
                  <TableHead className="hidden sm:table-cell">Updated</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.data.map((job) => (
                  <TableRow key={job.id} className="cursor-pointer">
                    <TableCell className="max-w-72">
                      <Link
                        href={`/jobs/${job.id}`}
                        className="block truncate font-medium hover:underline"
                      >
                        {job.title}
                      </Link>
                      <div className="truncate text-xs text-muted-foreground">
                        {[job.department, job.location, EMPLOYMENT_TYPE_LABELS[job.employmentType]]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant={JOB_STATUS_BADGE[job.status]}>
                        {JOB_STATUS_LABELS[job.status]}
                      </Badge>
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      {SENIORITY_LABELS[job.seniority]}
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">{job.skillCount}</TableCell>
                    <TableCell className="hidden text-muted-foreground sm:table-cell">
                      {dateFormat.format(new Date(job.updatedAt))}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {data && pageCount > 1 && (
        <div className="flex items-center justify-end gap-2 text-sm">
          <span className="text-muted-foreground">
            Page {page} of {pageCount} · {data.meta.total} jobs
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={page <= 1}
            onClick={() => setParams({ page: page - 1 })}
          >
            Previous
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={page >= pageCount}
            onClick={() => setParams({ page: page + 1 })}
          >
            Next
          </Button>
        </div>
      )}
    </div>
  );
}
