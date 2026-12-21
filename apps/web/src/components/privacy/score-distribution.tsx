'use client';

import {
  EVALUATION_DISCLAIMER,
  SCORE_BUCKETS,
  type ScoreDistribution as Distribution,
} from '@aiinterviewer/shared';
import { BarChart3Icon, InfoIcon } from 'lucide-react';
import { useState } from 'react';

import { AiDisclaimer } from '@/components/reports/recommendation-badge';
import { EmptyState } from '@/components/states/empty-state';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
import { useJobs } from '@/lib/hooks/use-jobs';
import { useScoreDistribution } from '@/lib/hooks/use-privacy';
import {
  bandClassName,
  bandSegments,
  monthLabel,
  SCORE_BAND_LABELS,
} from '@/lib/privacy/distribution';
import { formatRate } from '@/lib/privacy/labels';
import { RECOMMENDATION_LABELS, formatScore } from '@/lib/reports/labels';
import { cn } from '@/lib/utils';

import { AdminOnly } from './admin-only';

const MONTH_OPTIONS = [3, 6, 12] as const;

/**
 * F12-S12 — score distributions per job over time, for spotting drift or one-sided scoring.
 * Built from scores and outcomes only: no personal or protected attributes are collected.
 */
export function ScoreDistributionReport() {
  return (
    <AdminOnly what="score insights">
      <div className="space-y-6">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold">Score insights</h1>
          <p className="text-sm text-muted-foreground">
            How AI scores are spread over time, how often reviewers change them, and how often
            decisions go against the AI recommendation. Use it to spot drift or one-sided scoring
            and look closer; it is not a verdict on any candidate.
          </p>
          <AiDisclaimer text={EVALUATION_DISCLAIMER} />
        </div>
        <ReportCard />
      </div>
    </AdminOnly>
  );
}

function ReportCard() {
  const [jobId, setJobId] = useState('');
  const [months, setMonths] = useState<number>(6);
  const jobs = useJobs({ page: 1, pageSize: 100, search: undefined });
  const report = useScoreDistribution({ months, ...(jobId ? { jobId } : {}) });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Overall scores by month</CardTitle>
        <CardDescription>
          Each candidate&apos;s current evaluation, by the month it finished.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-3">
          <div className="w-full space-y-1.5 sm:w-64">
            <Label htmlFor="insights-job">Job</Label>
            <NativeSelect
              id="insights-job"
              value={jobId}
              onChange={(e) => setJobId(e.target.value)}
            >
              <option value="">All jobs</option>
              {jobs.data?.data.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.title}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="w-40 space-y-1.5">
            <Label htmlFor="insights-months">Period</Label>
            <NativeSelect
              id="insights-months"
              value={months}
              onChange={(e) => setMonths(Number(e.target.value))}
            >
              {MONTH_OPTIONS.map((m) => (
                <option key={m} value={m}>
                  Last {m} months
                </option>
              ))}
            </NativeSelect>
          </div>
        </div>

        {report.isPending ? (
          <Skeleton className="h-60 w-full" />
        ) : report.error ? (
          <p className="text-sm text-destructive">{report.error.message}</p>
        ) : report.data.months.every((m) => m.evaluated === 0) ? (
          <EmptyState
            icon={BarChart3Icon}
            title="No evaluations in this period"
            description="Figures appear once interviews have been evaluated."
          />
        ) : (
          <div className={cn('space-y-6', report.isPlaceholderData && 'opacity-60')}>
            <MonthsTable data={report.data} />
            <SkillsTable data={report.data} />
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function BandLegend() {
  return (
    <ul
      className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground"
      aria-label="Score bands"
    >
      {SCORE_BUCKETS.map((b) => (
        <li key={b} className="flex items-center gap-1.5">
          <span aria-hidden className={cn('inline-block size-3 rounded-sm', bandClassName(b))} />
          {SCORE_BAND_LABELS[b]}
        </li>
      ))}
    </ul>
  );
}

function MonthsTable({ data }: { data: Distribution }) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Spread of overall scores</h3>
        <BandLegend />
      </div>
      <Table data-testid="distribution-table">
        <TableHeader>
          <TableRow>
            <TableHead>Month</TableHead>
            <TableHead className="text-right">Evaluated</TableHead>
            <TableHead className="text-right">Average (AI)</TableHead>
            <TableHead className="w-[30%]">Spread</TableHead>
            <TableHead className="hidden md:table-cell">Recommendations</TableHead>
            <TableHead
              className="text-right"
              title="Evaluations with at least one score changed by a reviewer"
            >
              Changed by reviewer
            </TableHead>
            <TableHead
              className="text-right"
              title="Decided candidates whose decision went against the AI recommendation"
            >
              Decided against AI
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.months.map((m) => {
            const segments = bandSegments(m);
            const small = m.evaluated > 0 && m.evaluated < data.minSample;
            return (
              <TableRow key={m.month}>
                <TableCell className="whitespace-nowrap">
                  {monthLabel(m.month)}
                  {small && (
                    <Badge
                      variant="outline"
                      className="ml-2"
                      title={`Fewer than ${data.minSample} evaluations: read with care`}
                    >
                      small sample
                    </Badge>
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {m.evaluated}
                  {m.insufficientData > 0 && (
                    <span className="block text-xs text-muted-foreground">
                      {m.insufficientData} n/a
                    </span>
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {m.meanOverall === null ? '–' : formatScore(m.meanOverall)}
                  {m.meanAiOverall !== null && m.meanAiOverall !== m.meanOverall && (
                    <span className="block text-xs text-muted-foreground">
                      AI {formatScore(m.meanAiOverall)}
                    </span>
                  )}
                </TableCell>
                <TableCell>
                  {segments.length === 0 ? (
                    <span className="text-xs text-muted-foreground">–</span>
                  ) : (
                    <div
                      className="flex h-3 w-full gap-[2px]"
                      role="img"
                      aria-label={segments
                        .map((s) => `${SCORE_BAND_LABELS[s.bucket]}: ${s.count}`)
                        .join(', ')}
                    >
                      {segments.map((s, i) => (
                        <span
                          key={s.bucket}
                          title={`${SCORE_BAND_LABELS[s.bucket]}: ${s.count} (${s.share}%)`}
                          className={cn(
                            'h-full',
                            bandClassName(s.bucket),
                            i === 0 && 'rounded-l-[4px]',
                            i === segments.length - 1 && 'rounded-r-[4px]',
                          )}
                          style={{ flexGrow: s.count, flexBasis: 0, minWidth: 4 }}
                        />
                      ))}
                    </div>
                  )}
                </TableCell>
                <TableCell className="hidden text-xs text-muted-foreground md:table-cell">
                  {Object.entries(m.recommendations)
                    .filter(([, n]) => n > 0)
                    .map(
                      ([r, n]) =>
                        `${RECOMMENDATION_LABELS[r as keyof typeof RECOMMENDATION_LABELS]} ${n}`,
                    )
                    .join(' · ') || '–'}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {m.evaluated ? formatRate(m.overrideRate) : '–'}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatRate(m.disagreementRate)}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <InfoIcon className="mt-0.5 size-3.5 shrink-0" />A sudden shift in a job&apos;s spread, many
        changed scores or frequent decisions against the AI are reasons to review the interview plan
        and a sample of transcripts. Hover a band for its count.
      </p>
    </div>
  );
}

function SkillsTable({ data }: { data: Distribution }) {
  if (data.skills.length === 0) return null;
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold">Skills over the whole period</h3>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Skill</TableHead>
            <TableHead className="text-right">Scored</TableHead>
            <TableHead className="text-right">Average</TableHead>
            <TableHead className="text-right">Not enough evidence</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.skills.map((s) => (
            <TableRow key={s.name}>
              <TableCell>{s.name}</TableCell>
              <TableCell className="text-right tabular-nums">{s.scored}</TableCell>
              <TableCell className="text-right tabular-nums">
                {s.meanScore === null ? '–' : formatScore(s.meanScore)}
              </TableCell>
              <TableCell className="text-right tabular-nums">{s.insufficientData}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
