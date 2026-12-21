import {
  APPLICATION_STATUSES,
  EVALUATION_DISCLAIMER,
  type ActivityItem,
  type ApplicationDecision,
  type ApplicationStatus,
  type CandidateReport,
  type DashboardSummary,
  type JobAttention,
  type JobResultRow,
  type JobResults,
  type jobResultsQuerySchema,
  type PaginationMeta,
  type ReportEvent,
  type ReviewNote,
  type ReviewQueueItem,
  type ResultSkillColumn,
} from '@aiinterviewer/shared';
import type { z } from 'zod';

import { NotFoundError } from '../../lib/errors';
import type { TenantScope } from '../../lib/tenant';
import { toEvaluation } from '../evaluations/evaluations.service';

import type {
  DecisionRow,
  NoteRow,
  ReportsRepository,
  ResultsApplicationRow,
  ReviewQueueRow,
} from './reports.repository';

type JobResultsInput = z.output<typeof jobResultsQuerySchema>;

export const RECENT_ACTIVITY_LIMIT = 10;
export const JOBS_NEEDING_ATTENTION_LIMIT = 5;

const iso = (d: Date | null | undefined) => d?.toISOString() ?? null;
const round2 = (n: number) => Math.round(n * 100) / 100;

export function toDecision(row: DecisionRow): ApplicationDecision {
  return {
    id: row.id,
    decision: row.decision,
    note: row.note,
    decidedBy: { id: row.decidedBy.id, name: row.decidedBy.name },
    createdAt: row.createdAt.toISOString(),
  };
}

export function toNote(row: NoteRow): ReviewNote {
  return {
    id: row.id,
    body: row.body,
    author: { id: row.author.id, name: row.author.name },
    createdAt: row.createdAt.toISOString(),
  };
}

type ActivitySources = Awaited<ReturnType<ReportsRepository['recentActivity']>>;

/** Merges the activity sources, newest first. Ties keep source order (stable sort). */
export function mergeActivity(sources: ActivitySources, limit = RECENT_ACTIVITY_LIMIT) {
  const ref = (a: ActivitySources['sessions'][number]['application']) => ({
    applicationId: a.id,
    candidateName: `${a.candidate.firstName} ${a.candidate.lastName}`,
    jobId: a.job.id,
    jobTitle: a.job.title,
  });
  const items: ActivityItem[] = [
    ...sources.sessions.map((s) => ({
      type:
        s.status === 'ABANDONED'
          ? ('INTERVIEW_ABANDONED' as const)
          : ('INTERVIEW_COMPLETED' as const),
      at: s.endedAt!.toISOString(),
      ...ref(s.application),
      decision: null,
      recommendation: null,
      actorName: null,
    })),
    ...sources.evaluations.map((e) => ({
      type: 'EVALUATION_COMPLETED' as const,
      at: e.completedAt!.toISOString(),
      ...ref(e.application),
      decision: null,
      recommendation: e.recommendation,
      actorName: null,
    })),
    ...sources.decisions.map((d) => ({
      type: 'DECISION_RECORDED' as const,
      at: d.createdAt.toISOString(),
      ...ref(d.application),
      decision: d.decision,
      recommendation: null,
      actorName: d.decidedBy.name,
    })),
  ];
  return items.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
}

type JobsOverview = Awaited<ReturnType<ReportsRepository['openJobsOverview']>>;

/** Open jobs with candidates awaiting review, or without an approved template, most urgent first. */
export function jobsNeedingAttention(
  { jobs, byJobStatus, awaiting }: JobsOverview,
  limit = JOBS_NEEDING_ATTENTION_LIMIT,
): JobAttention[] {
  const awaitingByJob = new Map(awaiting.map((a) => [a.jobId, a._count._all]));
  return jobs
    .map((job) => {
      const counts = byJobStatus.filter((c) => c.jobId === job.id);
      return {
        jobId: job.id,
        title: job.title,
        awaitingReview: awaitingByJob.get(job.id) ?? 0,
        inProgress: counts
          .filter((c) => c.status === 'IN_PROGRESS')
          .reduce((n, c) => n + c._count._all, 0),
        totalCandidates: counts.reduce((n, c) => n + c._count._all, 0),
        templateApproved: job.templates.length > 0,
      };
    })
    .filter((j) => j.awaitingReview > 0 || !j.templateApproved)
    .sort(
      (a, b) =>
        b.awaitingReview - a.awaitingReview ||
        Number(a.templateApproved) - Number(b.templateApproved) ||
        a.title.localeCompare(b.title),
    )
    .slice(0, limit);
}

export function toResultRow(row: ResultsApplicationRow, skills: ResultSkillColumn[]): JobResultRow {
  const session = row.sessions[0];
  const evaluation = row.evaluations[0];
  const columns = new Set(skills.map((s) => s.skillId));
  const scores = (evaluation?.skillScores ?? [])
    .filter((s) => s.skillId !== null && columns.has(s.skillId))
    .map((s) => ({
      skillId: s.skillId!,
      skillScoreId: s.id,
      score: s.score,
      aiScore: s.aiScore,
      insufficientData: s.score === null,
      overridden: s._count.overrides > 0,
    }));
  return {
    applicationId: row.id,
    candidate: {
      id: row.candidate.id,
      firstName: row.candidate.firstName,
      lastName: row.candidate.lastName,
    },
    status: row.status,
    // listInterviewed only returns applications with a finished session.
    interviewStatus: session?.status ?? 'COMPLETED',
    interviewEndedAt: iso(session?.endedAt),
    evaluation: evaluation
      ? {
          id: evaluation.id,
          status: evaluation.status,
          overallScore: evaluation.overallScore,
          aiOverallScore: evaluation.aiOverallScore,
          recommendation: evaluation.recommendation,
          insufficientData: evaluation.insufficientData,
          overridden: evaluation.skillScores.some((s) => s._count.overrides > 0),
        }
      : null,
    scores,
    latestDecision: row.decisions[0]?.decision ?? null,
  };
}

type SortSpec = Pick<JobResultsInput, 'sort' | 'order' | 'skillId'>;

const fullName = (r: JobResultRow) => `${r.candidate.lastName} ${r.candidate.firstName}`;

/**
 * Sorts result rows. Missing values (not evaluated, insufficient data) always go last, whatever
 * the order; ties fall back to the name, so the order is stable across pages.
 */
export function sortResultRows(rows: JobResultRow[], { sort, order, skillId }: SortSpec) {
  const dir = order === 'asc' ? 1 : -1;
  const valueOf = (r: JobResultRow): number | string | null => {
    switch (sort) {
      case 'overall':
        return r.evaluation?.overallScore ?? null;
      case 'skill':
        return r.scores.find((s) => s.skillId === skillId)?.score ?? null;
      case 'completed':
        return r.interviewEndedAt;
      case 'name':
        return fullName(r).toLocaleLowerCase();
    }
  };
  return [...rows].sort((a, b) => {
    const va = valueOf(a);
    const vb = valueOf(b);
    if (va === null && vb !== null) return 1;
    if (vb === null && va !== null) return -1;
    if (va !== null && vb !== null && va !== vb) {
      const cmp =
        typeof va === 'number' ? va - (vb as number) : String(va).localeCompare(String(vb));
      return cmp * dir;
    }
    return fullName(a).localeCompare(fullName(b)) || a.applicationId.localeCompare(b.applicationId);
  });
}

function toReviewQueueItem(row: ReviewQueueRow): ReviewQueueItem {
  const evaluation = row.evaluations[0];
  return {
    applicationId: row.id,
    candidate: {
      id: row.candidate.id,
      firstName: row.candidate.firstName,
      lastName: row.candidate.lastName,
    },
    job: { id: row.job.id, title: row.job.title },
    status: row.status,
    interviewEndedAt: iso(row.sessions[0]?.endedAt),
    overallScore: evaluation?.overallScore ?? null,
    recommendation: evaluation?.recommendation ?? null,
    evaluationStatus: evaluation?.status ?? null,
  };
}

export function countEvents(events: { type: string }[]) {
  const count = (type: string) => events.filter((e) => e.type === type).length;
  return {
    tabSwitches: count('TAB_HIDDEN'),
    pastes: count('PASTE'),
    reconnects: count('RECONNECT'),
  };
}

export interface ReportsServiceDeps {
  repository: ReportsRepository;
  now?: () => Date;
}

/** F11: dashboard, review queue, job results and the candidate report (all read-only). */
export function createReportsService({ repository, now = () => new Date() }: ReportsServiceDeps) {
  return {
    async dashboardSummary(scope: TenantScope): Promise<DashboardSummary> {
      const [counts, average, activity, overview] = await Promise.all([
        repository.counts(scope),
        repository.averageCurrentScore(scope),
        repository.recentActivity(scope),
        repository.openJobsOverview(scope),
      ]);
      const pipeline = Object.fromEntries(APPLICATION_STATUSES.map((s) => [s, 0])) as Record<
        ApplicationStatus,
        number
      >;
      for (const g of counts.byStatus) pipeline[g.status] = g._count._all;
      return {
        kpis: {
          openJobs: counts.openJobs,
          invitesSent: counts.invitesSent,
          interviewsInProgress: counts.inProgress,
          interviewsCompleted: counts.completed,
          awaitingReview: counts.awaitingReview,
        },
        pipeline,
        averageOverallScore: average.average === null ? null : round2(average.average),
        evaluatedCount: average.count,
        recentActivity: mergeActivity(activity),
        jobsNeedingAttention: jobsNeedingAttention(overview),
        disclaimer: EVALUATION_DISCLAIMER,
      };
    },

    async reviewQueue(
      scope: TenantScope,
      { page, pageSize }: { page: number; pageSize: number },
    ): Promise<{ data: ReviewQueueItem[]; meta: PaginationMeta }> {
      const { items, total } = await repository.reviewQueue(scope, {
        skip: (page - 1) * pageSize,
        take: pageSize,
      });
      return { data: items.map(toReviewQueueItem), meta: { page, pageSize, total } };
    },

    async jobResults(
      scope: TenantScope,
      jobId: string,
      query: JobResultsInput,
    ): Promise<JobResults> {
      const job = await repository.findJobWithSkills(scope, jobId);
      if (!job) throw new NotFoundError('Job not found');
      const skills = job.skills.map((s) => ({
        skillId: s.id,
        name: s.name,
        weight: s.weight,
        mustHave: s.mustHave,
      }));
      if (query.sort === 'skill' && !skills.some((s) => s.skillId === query.skillId)) {
        throw new NotFoundError('Skill not found in this job');
      }
      const rows = (await repository.listInterviewed(scope, jobId, { status: query.status }))
        .map((r) => toResultRow(r, skills))
        .filter(
          (r) => !query.recommendation || r.evaluation?.recommendation === query.recommendation,
        );
      const sorted = sortResultRows(rows, query);
      const start = (query.page - 1) * query.pageSize;
      return {
        skills,
        data: sorted.slice(start, start + query.pageSize),
        meta: { page: query.page, pageSize: query.pageSize, total: sorted.length },
        disclaimer: EVALUATION_DISCLAIMER,
      };
    },

    /** Everything a reviewer needs on one page (and in the PDF). */
    async report(scope: TenantScope, applicationId: string): Promise<CandidateReport> {
      const application = await repository.findApplicationForReport(scope, applicationId);
      if (!application) throw new NotFoundError('Application not found');
      const evaluation = await repository.findCurrentEvaluation(scope, applicationId);
      const session = await repository.findSessionForReport(
        scope,
        applicationId,
        evaluation?.sessionId,
      );
      const events: ReportEvent[] = (session?.events ?? []).map((e) => ({
        id: e.id,
        type: e.type,
        payload:
          e.payload && typeof e.payload === 'object' && !Array.isArray(e.payload)
            ? (e.payload as Record<string, unknown>)
            : {},
        createdAt: e.createdAt.toISOString(),
      }));
      return {
        application: {
          id: application.id,
          status: application.status,
          createdAt: application.createdAt.toISOString(),
        },
        candidate: application.candidate,
        job: application.job,
        interview: session
          ? {
              sessionId: session.id,
              status: session.status,
              startedAt: iso(session.startedAt),
              endedAt: iso(session.endedAt),
              endReason: session.endReason,
              durationMinutes: session.durationMinutes,
              elapsedSeconds: session.elapsedSeconds,
            }
          : null,
        evaluation: evaluation ? toEvaluation(evaluation) : null,
        transcript: (session?.messages ?? []).map((m) => ({
          id: m.id,
          seq: m.seq,
          role: m.role,
          content: m.content,
          isFollowUp: m.isFollowUp,
          createdAt: m.createdAt.toISOString(),
        })),
        events,
        eventSummary: countEvents(events),
        decisions: application.decisions.map(toDecision),
        notes: application.reviewNotes.map(toNote),
        disclaimer: EVALUATION_DISCLAIMER,
        generatedAt: now().toISOString(),
      };
    },
  };
}

export type ReportsService = ReturnType<typeof createReportsService>;
