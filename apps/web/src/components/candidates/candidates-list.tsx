'use client';

import { SearchIcon, UsersIcon } from 'lucide-react';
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
import { candidateName } from '@/lib/candidates/labels';
import { useCandidates, useCanManageCandidates } from '@/lib/hooks/use-candidates';
import { cn } from '@/lib/utils';

import { CandidateDrawer } from './candidate-drawer';

const PAGE_SIZE = 25;
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

/** Every candidate in the organisation. Candidates are added from a job's Candidates tab. */
export function CandidatesList() {
  const canManage = useCanManageCandidates();
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [detailId, setDetailId] = useState<string | null>(null);
  const { data, isPending, error, isPlaceholderData } = useCandidates({
    page,
    pageSize: PAGE_SIZE,
    search: search || undefined,
  });

  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const pageCount = data ? Math.max(1, Math.ceil(data.meta.total / PAGE_SIZE)) : 1;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Candidates</h1>
          <p className="text-sm text-muted-foreground">
            Everyone you have added to a job. Add candidates from a job’s Candidates tab.
          </p>
        </div>
        <div className="relative w-full sm:w-72">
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
        <Skeleton className="h-64 w-full" />
      ) : error ? (
        <p className="text-sm text-destructive">{error.message}</p>
      ) : data.data.length === 0 ? (
        <EmptyState
          icon={UsersIcon}
          title={search ? 'No candidates match your search' : 'No candidates yet'}
          description={
            search
              ? 'Try another name or email.'
              : 'Open a job and add candidates from its Candidates tab.'
          }
        />
      ) : (
        <Card className="py-2">
          <CardContent className={cn('px-2', isPlaceholderData && 'opacity-60')}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Candidate</TableHead>
                  <TableHead className="hidden sm:table-cell">Jobs</TableHead>
                  <TableHead className="hidden md:table-cell">Resume</TableHead>
                  <TableHead className="hidden sm:table-cell">Updated</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.data.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="max-w-72">
                      {canManage ? (
                        <button
                          type="button"
                          className="block max-w-full truncate text-left font-medium hover:underline"
                          onClick={() => setDetailId(c.id)}
                        >
                          {candidateName(c)}
                        </button>
                      ) : (
                        <div className="truncate font-medium">{candidateName(c)}</div>
                      )}
                      <div className="truncate text-xs text-muted-foreground">{c.email}</div>
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">{c.applicationCount}</TableCell>
                    <TableCell className="hidden md:table-cell">
                      {c.hasResume ? <Badge variant="secondary">Uploaded</Badge> : '—'}
                    </TableCell>
                    <TableCell className="hidden text-muted-foreground sm:table-cell">
                      {dateFormat.format(new Date(c.updatedAt))}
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
