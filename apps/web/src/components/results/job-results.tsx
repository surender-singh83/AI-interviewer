'use client';

import {
  RECOMMENDATIONS,
  type ApplicationStatus,
  type JobResultRow,
  type Recommendation,
  type ResultsSort,
} from '@aiinterviewer/shared';
import { ArrowDownIcon, ArrowUpIcon, BarChart3Icon, PencilIcon } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

import { AiDisclaimer, RecommendationBadge } from '@/components/reports/recommendation-badge';
import { EmptyState } from '@/components/states/empty-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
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
import {
  APPLICATION_STATUS_BADGE,
  APPLICATION_STATUS_LABELS,
  candidateName,
} from '@/lib/candidates/labels';
import { useJobResults } from '@/lib/hooks/use-reports';
import { HEATMAP_LEGEND, scoreCellStyle } from '@/lib/reports/heatmap';
import { DECISION_LABELS, formatScore, RECOMMENDATION_LABELS } from '@/lib/reports/labels';
import { cn } from '@/lib/utils';

const PAGE_SIZE = 25;
const STATUS_FILTERS: (ApplicationStatus | undefined)[] = [
  undefined,
  'COMPLETED',
  'EVALUATED',
  'ADVANCED',
  'REJECTED',
];
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

type SortState = { sort: ResultsSort; order: 'asc' | 'desc'; skillId?: string };

function SortHeader({
  label,
  active,
  order,
  onClick,
  className,
  title,
}: {
  label: string;
  active: boolean;
  order: 'asc' | 'desc';
  onClick: () => void;
  className?: string;
  title?: string;
}) {
  const Icon = order === 'asc' ? ArrowUpIcon : ArrowDownIcon;
  return (
    <TableHead
      aria-sort={active ? (order === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={className}
    >
      <button
        type="button"
        title={title}
        onClick={onClick}
        className={cn(
          'inline-flex max-w-32 items-center gap-1 font-medium hover:text-foreground',
          active ? 'text-foreground' : 'text-muted-foreground',
        )}
      >
        <span className="truncate">{label}</span>
        {active && <Icon className="size-3.5 shrink-0" aria-hidden />}
      </button>
    </TableHead>
  );
}

function ScoreCell({ row, skillId }: { row: JobResultRow; skillId: string }) {
  const cell = row.scores.find((s) => s.skillId === skillId);
  if (!row.evaluation || row.evaluation.status !== 'COMPLETED' || !cell) {
    return <TableCell className="text-center text-muted-foreground">—</TableCell>;
  }
  const style = scoreCellStyle(cell.score);
  return (
    <TableCell className="p-1 text-center">
      <Link
        href={`/applications/${row.applicationId}#skill-${cell.skillScoreId}`}
        className={cn(
          'inline-flex h-8 w-12 items-center justify-center gap-0.5 rounded-[4px] text-sm font-semibold tabular-nums hover:ring-2 hover:ring-ring focus-visible:ring-2 focus-visible:ring-ring',
          style.className,
        )}
        title={
          cell.score === null
            ? 'Insufficient data'
            : cell.overridden
              ? `Score ${cell.score} (AI: ${cell.aiScore ?? 'insufficient data'}), changed by a reviewer`
              : `Score ${cell.score}`
        }
      >
        {style.label}
        {cell.overridden && (
          <>
            <PencilIcon className="size-3" aria-hidden />
            <span className="sr-only">(changed by a reviewer)</span>
          </>
        )}
      </Link>
    </TableCell>
  );
}

/** F11-S7 — compare a job's interviewed candidates: overall, recommendation and per-skill heat map. */
export function JobResults({ jobId }: { jobId: string }) {
  const [sort, setSort] = useState<SortState>({ sort: 'overall', order: 'desc' });
  const [status, setStatus] = useState<ApplicationStatus | undefined>();
  const [recommendation, setRecommendation] = useState<Recommendation | undefined>();
  const [page, setPage] = useState(1);
  const { data, isPending, error, isPlaceholderData } = useJobResults(jobId, {
    ...sort,
    status,
    recommendation,
    page,
    pageSize: PAGE_SIZE,
  });

  /** Clicking the active column flips the order; a new column starts with its natural order. */
  function sortBy(next: ResultsSort, skillId?: string) {
    setPage(1);
    setSort((prev) =>
      prev.sort === next && prev.skillId === skillId
        ? { ...prev, order: prev.order === 'asc' ? 'desc' : 'asc' }
        : { sort: next, skillId, order: next === 'name' ? 'asc' : 'desc' },
    );
  }

  const filtered = !!status || !!recommendation;
  const pageCount = data ? Math.max(1, Math.ceil(data.meta.total / PAGE_SIZE)) : 1;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Results</h2>
          <p className="text-sm text-muted-foreground">
            Interviewed candidates, scored 1–5 per skill against the rubric. Open a candidate to
            read the evidence.
          </p>
        </div>
        {data && <AiDisclaimer text={data.disclaimer} />}
      </div>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div role="tablist" aria-label="Filter by status" className="flex flex-wrap gap-1">
          {STATUS_FILTERS.map((value) => (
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
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">Recommendation</span>
          <NativeSelect
            aria-label="Filter by recommendation"
            className="w-40"
            value={recommendation ?? ''}
            onChange={(e) => {
              setRecommendation((e.target.value || undefined) as Recommendation | undefined);
              setPage(1);
            }}
          >
            <option value="">Any</option>
            {RECOMMENDATIONS.map((r) => (
              <option key={r} value={r}>
                {RECOMMENDATION_LABELS[r]}
              </option>
            ))}
          </NativeSelect>
        </label>
      </div>

      {isPending ? (
        <Skeleton className="h-64 w-full" />
      ) : error ? (
        <p className="text-sm text-destructive">{error.message}</p>
      ) : data.data.length === 0 ? (
        <EmptyState
          icon={BarChart3Icon}
          title={filtered ? 'No candidates match these filters' : 'No interviews yet'}
          description={
            filtered
              ? 'Try another status or recommendation.'
              : 'Results appear here once candidates finish their interview.'
          }
        />
      ) : (
        <>
          <Card className="py-2">
            <CardContent className={cn('overflow-x-auto px-2', isPlaceholderData && 'opacity-60')}>
              <Table>
                <TableHeader>
                  <TableRow>
                    <SortHeader
                      label="Candidate"
                      active={sort.sort === 'name'}
                      order={sort.order}
                      onClick={() => sortBy('name')}
                    />
                    <SortHeader
                      label="Overall"
                      className="text-right"
                      active={sort.sort === 'overall'}
                      order={sort.order}
                      onClick={() => sortBy('overall')}
                    />
                    <TableHead>Recommendation</TableHead>
                    {data.skills.map((skill) => (
                      <SortHeader
                        key={skill.skillId}
                        label={skill.name}
                        title={`${skill.name} · weight ${skill.weight}${skill.mustHave ? ' · must-have' : ''}`}
                        className="text-center"
                        active={sort.sort === 'skill' && sort.skillId === skill.skillId}
                        order={sort.order}
                        onClick={() => sortBy('skill', skill.skillId)}
                      />
                    ))}
                    <TableHead>Status</TableHead>
                    <SortHeader
                      label="Interview ended"
                      className="hidden lg:table-cell"
                      active={sort.sort === 'completed'}
                      order={sort.order}
                      onClick={() => sortBy('completed')}
                    />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.data.map((row) => (
                    <TableRow key={row.applicationId}>
                      <TableCell className="max-w-48">
                        <Link
                          href={`/applications/${row.applicationId}`}
                          className="block truncate font-medium hover:underline"
                        >
                          {candidateName(row.candidate)}
                        </Link>
                        {row.interviewStatus === 'ABANDONED' && (
                          <span className="text-xs text-muted-foreground">Left unfinished</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">
                        {row.evaluation?.status === 'COMPLETED'
                          ? formatScore(row.evaluation.overallScore)
                          : '—'}
                        {row.evaluation?.overridden && (
                          <span className="sr-only"> (includes reviewer changes)</span>
                        )}
                      </TableCell>
                      <TableCell>
                        {!row.evaluation ? (
                          <Badge variant="outline">Not evaluated</Badge>
                        ) : row.evaluation.status === 'COMPLETED' ? (
                          <RecommendationBadge
                            recommendation={row.evaluation.recommendation}
                            insufficientData={row.evaluation.insufficientData}
                          />
                        ) : row.evaluation.status === 'FAILED' ? (
                          <Badge variant="destructive">Evaluation failed</Badge>
                        ) : (
                          <Badge variant="secondary">Evaluating…</Badge>
                        )}
                      </TableCell>
                      {data.skills.map((skill) => (
                        <ScoreCell key={skill.skillId} row={row} skillId={skill.skillId} />
                      ))}
                      <TableCell>
                        <Badge variant={APPLICATION_STATUS_BADGE[row.status]}>
                          {row.latestDecision === 'HOLD'
                            ? DECISION_LABELS.HOLD
                            : APPLICATION_STATUS_LABELS[row.status]}
                        </Badge>
                      </TableCell>
                      <TableCell className="hidden text-muted-foreground lg:table-cell">
                        {row.interviewEndedAt
                          ? dateFormat.format(new Date(row.interviewEndedAt))
                          : '—'}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
            <div className="flex flex-wrap items-center gap-2" aria-label="Score colours">
              <span>Score</span>
              {HEATMAP_LEGEND.map((l) => (
                <span
                  key={l.score}
                  className={cn(
                    'inline-flex size-6 items-center justify-center rounded-[4px] font-semibold',
                    l.className,
                  )}
                >
                  {l.score}
                </span>
              ))}
              <span className="inline-flex h-6 items-center rounded-[4px] bg-muted px-1.5">
                n/a
              </span>
              <span>= insufficient data</span>
              <span className="inline-flex items-center gap-1">
                <PencilIcon className="size-3" aria-hidden /> changed by a reviewer
              </span>
            </div>
            {pageCount > 1 && (
              <div className="flex items-center gap-2 text-sm">
                <span>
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
        </>
      )}
    </div>
  );
}
