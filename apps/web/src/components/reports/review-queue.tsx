'use client';

import { ClipboardCheckIcon } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

import { EmptyState } from '@/components/states/empty-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
import { useReviewQueue } from '@/lib/hooks/use-reports';
import { formatScore } from '@/lib/reports/labels';
import { cn } from '@/lib/utils';

import { RecommendationBadge } from './recommendation-badge';

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

/** Interviewed candidates with no decision yet, longest waiting first (dashboard + /reports). */
export function ReviewQueueTable({
  pageSize = 20,
  paginate = true,
}: {
  pageSize?: number;
  paginate?: boolean;
}) {
  const [page, setPage] = useState(1);
  const { data, isPending, error, isPlaceholderData } = useReviewQueue({ page, pageSize });

  if (isPending) return <Skeleton className="h-40 w-full" />;
  if (error) return <p className="text-sm text-destructive">{error.message}</p>;
  if (data.data.length === 0) {
    return (
      <EmptyState
        icon={ClipboardCheckIcon}
        title="No one is waiting for review"
        description="Candidates appear here when their interview is over and no decision has been recorded."
      />
    );
  }
  const pageCount = Math.max(1, Math.ceil(data.meta.total / pageSize));

  return (
    <div className="space-y-3">
      <Table className={cn(isPlaceholderData && 'opacity-60')}>
        <TableHeader>
          <TableRow>
            <TableHead>Candidate</TableHead>
            <TableHead className="hidden sm:table-cell">Job</TableHead>
            <TableHead className="text-right">Overall</TableHead>
            <TableHead>Recommendation</TableHead>
            <TableHead className="hidden md:table-cell">Interview ended</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.data.map((item) => (
            <TableRow key={item.applicationId}>
              <TableCell className="max-w-56">
                <Link
                  href={`/applications/${item.applicationId}`}
                  className="block truncate font-medium hover:underline"
                >
                  {candidateName(item.candidate)}
                </Link>
                <span className="text-xs text-muted-foreground sm:hidden">{item.job.title}</span>
              </TableCell>
              <TableCell className="hidden max-w-48 truncate sm:table-cell">
                <Link href={`/jobs/${item.job.id}/results`} className="hover:underline">
                  {item.job.title}
                </Link>
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {formatScore(item.overallScore)}
              </TableCell>
              <TableCell>
                {item.evaluationStatus === 'COMPLETED' ? (
                  <RecommendationBadge recommendation={item.recommendation} insufficientData />
                ) : item.evaluationStatus === 'FAILED' ? (
                  <Badge variant="destructive">Evaluation failed</Badge>
                ) : item.evaluationStatus ? (
                  <Badge variant="secondary">Evaluating…</Badge>
                ) : (
                  <Badge variant="outline">Not evaluated</Badge>
                )}
              </TableCell>
              <TableCell className="hidden text-muted-foreground md:table-cell">
                {item.interviewEndedAt ? dateFormat.format(new Date(item.interviewEndedAt)) : '—'}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {paginate && pageCount > 1 && (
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
    </div>
  );
}
