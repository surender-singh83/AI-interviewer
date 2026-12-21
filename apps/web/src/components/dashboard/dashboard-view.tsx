'use client';

import {
  ActivityIcon,
  BriefcaseIcon,
  ClipboardCheckIcon,
  MailIcon,
  MessagesSquareIcon,
  TimerIcon,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';

import { AiDisclaimer } from '@/components/reports/recommendation-badge';
import { ReviewQueueTable } from '@/components/reports/review-queue';
import { EmptyState } from '@/components/states/empty-state';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useDashboardSummary } from '@/lib/hooks/use-reports';
import { activityVerb, formatScore } from '@/lib/reports/labels';

import { PipelineChart } from './pipeline-chart';

const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function KpiTile({
  label,
  value,
  icon: Icon,
  href,
}: {
  label: string;
  value: number | string;
  icon: LucideIcon;
  href?: string;
}) {
  const body = (
    <Card className="h-full gap-2 py-4 transition-colors hover:bg-accent/40">
      <CardContent className="flex items-start justify-between gap-2 px-4">
        <div>
          <p className="text-sm text-muted-foreground">{label}</p>
          <p className="mt-1 text-3xl font-semibold tabular-nums">{value}</p>
        </div>
        <Icon className="size-5 text-muted-foreground" aria-hidden />
      </CardContent>
    </Card>
  );
  return href ? (
    <Link href={href} className="rounded-xl focus-visible:ring-2 focus-visible:ring-ring">
      {body}
    </Link>
  ) : (
    body
  );
}

/** F11-S6 — pipeline health across jobs, what needs attention, and recent activity. */
export function DashboardView() {
  const { data, isPending, error, refetch } = useDashboardSummary();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Dashboard</h1>
        <p className="text-sm text-muted-foreground">Interview activity across your jobs.</p>
      </div>

      {isPending ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
      ) : error ? (
        <p className="text-sm text-destructive">
          {error.message}{' '}
          <button type="button" className="underline" onClick={() => void refetch()}>
            Try again
          </button>
        </p>
      ) : (
        <>
          <section aria-label="Key figures" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <KpiTile
              label="Open jobs"
              value={data.kpis.openJobs}
              icon={BriefcaseIcon}
              href="/jobs"
            />
            <KpiTile label="Invites sent" value={data.kpis.invitesSent} icon={MailIcon} />
            <KpiTile
              label="Interviews in progress"
              value={data.kpis.interviewsInProgress}
              icon={TimerIcon}
            />
            <KpiTile
              label="Interviews completed"
              value={data.kpis.interviewsCompleted}
              icon={MessagesSquareIcon}
            />
            <KpiTile
              label="Awaiting review"
              value={data.kpis.awaitingReview}
              icon={ClipboardCheckIcon}
              href="/reports"
            />
          </section>

          <div className="grid gap-6 lg:grid-cols-5">
            <Card className="lg:col-span-3">
              <CardHeader>
                <CardTitle>Pipeline</CardTitle>
                <CardDescription>Candidates by stage, all jobs.</CardDescription>
              </CardHeader>
              <CardContent>
                <PipelineChart pipeline={data.pipeline} />
              </CardContent>
            </Card>
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle>Average overall score</CardTitle>
                <CardDescription>
                  Current evaluations ({data.evaluatedCount} candidate
                  {data.evaluatedCount === 1 ? '' : 's'}).
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-5xl font-semibold tabular-nums">
                  {formatScore(data.averageOverallScore)}
                  {data.averageOverallScore !== null && (
                    <span className="text-lg font-normal text-muted-foreground"> / 5</span>
                  )}
                </p>
                <AiDisclaimer text={data.disclaimer} />
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Jobs needing attention</CardTitle>
                <CardDescription>
                  Candidates waiting for a decision, or no approved plan.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {data.jobsNeedingAttention.length === 0 ? (
                  <EmptyState
                    icon={BriefcaseIcon}
                    title="Nothing waiting"
                    description="Every open job is up to date."
                  />
                ) : (
                  <ul className="divide-y">
                    {data.jobsNeedingAttention.map((job) => (
                      <li key={job.jobId} className="flex items-center justify-between gap-3 py-3">
                        <div className="min-w-0">
                          <Link
                            href={
                              job.awaitingReview > 0 || job.templateApproved
                                ? `/jobs/${job.jobId}/results`
                                : `/jobs/${job.jobId}/template`
                            }
                            className="block truncate font-medium hover:underline"
                          >
                            {job.title}
                          </Link>
                          <p className="text-xs text-muted-foreground">
                            {job.totalCandidates} candidates · {job.inProgress} interviewing
                          </p>
                        </div>
                        {job.awaitingReview > 0 ? (
                          <Badge variant="warning">{job.awaitingReview} to review</Badge>
                        ) : (
                          <Badge variant="outline">Plan not approved</Badge>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Recent activity</CardTitle>
                <CardDescription>Interviews, evaluations and decisions.</CardDescription>
              </CardHeader>
              <CardContent>
                {data.recentActivity.length === 0 ? (
                  <EmptyState
                    icon={ActivityIcon}
                    title="No activity yet"
                    description="Finished interviews and decisions will show up here."
                  />
                ) : (
                  <ol className="space-y-3">
                    {data.recentActivity.map((item, i) => (
                      <li key={`${item.type}-${item.applicationId}-${i}`} className="text-sm">
                        <Link
                          href={`/applications/${item.applicationId}`}
                          className="font-medium hover:underline"
                        >
                          {item.candidateName}
                        </Link>{' '}
                        {activityVerb(item)}
                        <div className="text-xs text-muted-foreground">
                          {item.jobTitle} · {timeFormat.format(new Date(item.at))}
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-3">
              <div className="space-y-1.5">
                <CardTitle>Awaiting review</CardTitle>
                <CardDescription>Interviewed candidates with no decision yet.</CardDescription>
              </div>
              <Link
                href="/reports"
                className="text-sm font-medium underline-offset-4 hover:underline"
              >
                View all
              </Link>
            </CardHeader>
            <CardContent>
              <ReviewQueueTable pageSize={5} paginate={false} />
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
