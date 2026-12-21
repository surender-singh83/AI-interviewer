'use client';

import type { CandidateReport as Report, EvaluationErrorCode } from '@aiinterviewer/shared';
import { ArrowLeftIcon, DownloadIcon, RefreshCwIcon } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { AiDisclaimer, RecommendationBadge } from '@/components/reports/recommendation-badge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { candidateReportPdfUrl } from '@/lib/api';
import {
  APPLICATION_STATUS_BADGE,
  APPLICATION_STATUS_LABELS,
  candidateName,
} from '@/lib/candidates/labels';
import { useCandidateReport, useCanReview, useRerunEvaluation } from '@/lib/hooks/use-reports';
import { END_REASON_LABELS, EVENT_LABELS, formatScore, messageAnchor } from '@/lib/reports/labels';

import { DecisionPanel } from './decision-panel';
import { NotesPanel } from './notes-panel';
import { SkillScoreCard } from './skill-score-card';
import { Transcript } from './transcript';

const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const HIGHLIGHT_MS = 2_500;

const FAILURE_TEXT: Record<EvaluationErrorCode, string> = {
  AI_UNAVAILABLE: 'The AI service was unavailable.',
  AI_REFUSED: 'The AI declined to evaluate this interview.',
  AI_UNUSABLE_ANSWER: 'The AI’s answers could not be used.',
  AI_BUDGET_EXCEEDED: 'The AI usage budget was reached.',
  NO_RUBRIC: 'The interview plan has no rubric.',
  SESSION_NOT_FINISHED: 'The interview was not finished.',
  INTERNAL: 'Something went wrong.',
};

function EvaluationSection({
  report,
  canReview,
  onJump,
}: {
  report: Report;
  canReview: boolean;
  onJump: (seq: number) => void;
}) {
  const ev = report.evaluation;
  if (!ev) {
    return (
      <Card>
        <CardContent className="text-sm text-muted-foreground">
          {report.interview ? 'This interview has not been evaluated.' : 'No interview yet.'}
        </CardContent>
      </Card>
    );
  }
  if (ev.status === 'PENDING' || ev.status === 'RUNNING') {
    return (
      <Card>
        <CardContent className="flex items-center gap-2 text-sm text-muted-foreground">
          <RefreshCwIcon className="size-4 animate-spin" aria-hidden /> The AI is evaluating this
          interview. This page updates by itself.
        </CardContent>
      </Card>
    );
  }
  if (ev.status === 'FAILED') {
    return (
      <Card>
        <CardContent className="text-sm">
          <span className="font-medium">The evaluation failed.</span>{' '}
          {ev.errorCode ? FAILURE_TEXT[ev.errorCode] : ''} {canReview && 'You can run it again.'}
        </CardContent>
      </Card>
    );
  }
  return (
    <div className="space-y-4">
      {(ev.summary || ev.strengths.length > 0 || ev.concerns.length > 0) && (
        <Card>
          <CardHeader>
            <CardTitle>Summary</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {ev.summary && <p>{ev.summary}</p>}
            <div className="grid gap-4 sm:grid-cols-2">
              {ev.strengths.length > 0 && (
                <div>
                  <p className="mb-1 font-medium">Strengths</p>
                  <ul className="list-disc space-y-1 pl-5">
                    {ev.strengths.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ul>
                </div>
              )}
              {ev.concerns.length > 0 && (
                <div>
                  <p className="mb-1 font-medium">Concerns</p>
                  <ul className="list-disc space-y-1 pl-5">
                    {ev.concerns.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        {ev.skillScores.map((s) => (
          <SkillScoreCard key={s.id} skill={s} canEdit={canReview} onJump={onJump} />
        ))}
      </div>
    </div>
  );
}

/** F11-S8 — everything a reviewer needs to decide, on one page. */
export function CandidateReport({ applicationId }: { applicationId: string }) {
  const { data: report, isPending, error } = useCandidateReport(applicationId);
  const canReview = useCanReview();
  const rerun = useRerunEvaluation(applicationId);
  const [highlightedSeq, setHighlightedSeq] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  /** Evidence → transcript: scroll the message into view, focus it and highlight it briefly. */
  const jumpTo = useCallback((seq: number) => {
    const el = document.getElementById(messageAnchor(seq));
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.focus({ preventScroll: true });
    setHighlightedSeq(seq);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setHighlightedSeq(null), HIGHLIGHT_MS);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);

  // A link from the results heat map (#skill-<id>) arrives before the data: scroll once loaded.
  const loaded = !!report;
  useEffect(() => {
    if (!loaded || !window.location.hash) return;
    document.getElementById(window.location.hash.slice(1))?.scrollIntoView({ block: 'start' });
  }, [loaded]);

  if (isPending) return <Skeleton className="h-96 w-full" />;
  if (error) return <p className="text-sm text-destructive">{error.message}</p>;

  const name = candidateName(report.candidate);
  const ev = report.evaluation;
  const done = ev?.status === 'COMPLETED';
  const interviewOver =
    report.interview?.status === 'COMPLETED' || report.interview?.status === 'ABANDONED';
  const evaluating = ev?.status === 'PENDING' || ev?.status === 'RUNNING';

  return (
    <div className="space-y-6">
      <Link
        href={`/jobs/${report.job.id}/results`}
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeftIcon className="size-4" /> {report.job.title} results
      </Link>

      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold">{name}</h1>
          <p className="text-sm text-muted-foreground">
            {report.candidate.email} ·{' '}
            <Link href={`/jobs/${report.job.id}`} className="hover:underline">
              {report.job.title}
            </Link>
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Badge variant={APPLICATION_STATUS_BADGE[report.application.status]}>
              {APPLICATION_STATUS_LABELS[report.application.status]}
            </Badge>
            {done && (
              <RecommendationBadge
                recommendation={ev.recommendation}
                insufficientData={ev.insufficientData}
              />
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-start gap-4">
          {done && (
            <div className="text-right">
              <p className="text-xs text-muted-foreground">Overall score</p>
              <p className="text-3xl font-semibold tabular-nums">
                {formatScore(ev.overallScore)}
                <span className="text-base font-normal text-muted-foreground"> / 5</span>
              </p>
              {ev.overallScore !== ev.aiOverallScore && (
                <p className="text-xs text-muted-foreground">
                  AI: {formatScore(ev.aiOverallScore)}
                </p>
              )}
            </div>
          )}
          <div className="flex flex-col items-end gap-2">
            <Button asChild variant="outline" size="sm">
              <a href={candidateReportPdfUrl(applicationId)} download>
                <DownloadIcon /> Download PDF
              </a>
            </Button>
            {canReview && interviewOver && !evaluating && (
              <Button
                variant="ghost"
                size="sm"
                disabled={rerun.isPending}
                onClick={() =>
                  rerun.mutate(undefined, {
                    onSuccess: () => toast.success('Evaluation queued.'),
                    onError: (err) => toast.error(err.message),
                  })
                }
              >
                <RefreshCwIcon /> {ev ? 'Re-run evaluation' : 'Evaluate'}
              </Button>
            )}
          </div>
        </div>
      </header>

      <AiDisclaimer
        text={`${report.disclaimer}. Scores support your decision; they do not make it.`}
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <section aria-labelledby="scores-heading" className="space-y-3">
            <h2 id="scores-heading" className="text-lg font-semibold">
              Scores and evidence
            </h2>
            <EvaluationSection report={report} canReview={canReview} onJump={jumpTo} />
          </section>

          <section aria-labelledby="transcript-heading" className="space-y-3">
            <h2 id="transcript-heading" className="text-lg font-semibold">
              Transcript
            </h2>
            <Transcript messages={report.transcript} highlightedSeq={highlightedSeq} />
          </section>
        </div>

        <aside className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Decision</CardTitle>
              <CardDescription>You decide; the AI does not.</CardDescription>
            </CardHeader>
            <CardContent>
              <DecisionPanel
                applicationId={applicationId}
                candidateName={name}
                status={report.application.status}
                decisions={report.decisions}
                canDecide={canReview}
              />
              {!canReview && report.decisions.length === 0 && (
                <p className="text-sm text-muted-foreground">No decision recorded yet.</p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Interview</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {report.interview ? (
                <>
                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                    <dt className="text-muted-foreground">Started</dt>
                    <dd>
                      {report.interview.startedAt
                        ? timeFormat.format(new Date(report.interview.startedAt))
                        : '—'}
                    </dd>
                    <dt className="text-muted-foreground">Ended</dt>
                    <dd>
                      {report.interview.endedAt
                        ? timeFormat.format(new Date(report.interview.endedAt))
                        : '—'}
                    </dd>
                    <dt className="text-muted-foreground">Time used</dt>
                    <dd>
                      {Math.round(report.interview.elapsedSeconds / 60)} of{' '}
                      {report.interview.durationMinutes} min
                    </dd>
                    {report.interview.endReason && (
                      <>
                        <dt className="text-muted-foreground">Ending</dt>
                        <dd>{END_REASON_LABELS[report.interview.endReason]}</dd>
                      </>
                    )}
                  </dl>
                  <div className="flex flex-wrap gap-2">
                    <Badge variant="outline">{report.eventSummary.tabSwitches} tab switches</Badge>
                    <Badge variant="outline">{report.eventSummary.pastes} pastes</Badge>
                    <Badge variant="outline">{report.eventSummary.reconnects} reconnects</Badge>
                  </div>
                  {report.events.length > 0 && (
                    <details className="text-xs">
                      <summary className="cursor-pointer text-muted-foreground">
                        Session events ({report.events.length})
                      </summary>
                      <ul className="mt-2 space-y-1">
                        {report.events.map((e) => (
                          <li key={e.id}>
                            <span className="text-muted-foreground">
                              {timeFormat.format(new Date(e.createdAt))}
                            </span>{' '}
                            {EVENT_LABELS[e.type]}
                            {typeof e.payload.chars === 'number' &&
                              ` (${e.payload.chars} characters)`}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                  <p className="text-xs text-muted-foreground">
                    Tab switches and pastes are context, not proof of cheating.
                  </p>
                </>
              ) : (
                <p className="text-muted-foreground">No interview yet.</p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Notes</CardTitle>
            </CardHeader>
            <CardContent>
              <NotesPanel applicationId={applicationId} notes={report.notes} canAdd={canReview} />
            </CardContent>
          </Card>

          {report.decisions.length > 1 && (
            <Card>
              <CardHeader>
                <CardTitle>Decision history</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="space-y-2 text-sm">
                  {report.decisions.map((d) => (
                    <li key={d.id}>
                      <span className="font-medium">{d.decision.toLowerCase()}</span> by{' '}
                      {d.decidedBy.name}{' '}
                      <span className="text-muted-foreground">
                        {timeFormat.format(new Date(d.createdAt))}
                      </span>
                      {d.note && <span className="block text-muted-foreground">“{d.note}”</span>}
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}
        </aside>
      </div>
    </div>
  );
}
