import type { Prisma } from '../../generated/prisma/client';
import type { PrismaClient } from '../../lib/prisma';
import { scoped, type TenantScope } from '../../lib/tenant';
import { evaluationInclude } from '../evaluations/evaluations.repository';

// F11 read models: dashboard, review queue, job results and the candidate report. Every query is
// tenant-scoped (by `orgId`, or through a tenant-scoped parent). Names, emails and transcripts
// are PII: returned to signed-in staff of the organisation, never logged.

/** Interviewed (COMPLETED / EVALUATED) and no hiring decision recorded yet. */
export const AWAITING_REVIEW = {
  status: { in: ['COMPLETED', 'EVALUATED'] },
  decisions: { none: {} },
} as const satisfies Prisma.ApplicationWhereInput;

const FINISHED_SESSION_STATUSES = ['COMPLETED', 'ABANDONED', 'TERMINATED'] as const;

const applicationRef = {
  select: {
    id: true,
    candidate: { select: { firstName: true, lastName: true } },
    job: { select: { id: true, title: true } },
  },
} as const;

const latestEvaluationSummary = {
  orderBy: { createdAt: 'desc' },
  take: 1,
  select: { id: true, status: true, overallScore: true, recommendation: true },
} as const;

const latestSession = {
  orderBy: { createdAt: 'desc' },
  take: 1,
  select: { status: true, endedAt: true },
} as const;

const resultsInclude = {
  candidate: { select: { id: true, firstName: true, lastName: true } },
  sessions: latestSession,
  evaluations: {
    orderBy: { createdAt: 'desc' },
    take: 1,
    select: {
      id: true,
      status: true,
      overallScore: true,
      aiOverallScore: true,
      recommendation: true,
      insufficientData: true,
      skillScores: {
        select: {
          id: true,
          skillId: true,
          score: true,
          aiScore: true,
          _count: { select: { overrides: true } },
        },
      },
    },
  },
  decisions: { orderBy: { createdAt: 'desc' }, take: 1, select: { decision: true } },
} as const satisfies Prisma.ApplicationInclude;

export type ResultsApplicationRow = Prisma.ApplicationGetPayload<{
  include: typeof resultsInclude;
}>;

const reviewQueueInclude = {
  candidate: { select: { id: true, firstName: true, lastName: true } },
  job: { select: { id: true, title: true } },
  sessions: latestSession,
  evaluations: latestEvaluationSummary,
} as const satisfies Prisma.ApplicationInclude;

export type ReviewQueueRow = Prisma.ApplicationGetPayload<{ include: typeof reviewQueueInclude }>;

export const decisionInclude = {
  decidedBy: { select: { id: true, name: true } },
} as const satisfies Prisma.ApplicationDecisionInclude;
export type DecisionRow = Prisma.ApplicationDecisionGetPayload<{
  include: typeof decisionInclude;
}>;

export const noteInclude = {
  author: { select: { id: true, name: true } },
} as const satisfies Prisma.ReviewNoteInclude;
export type NoteRow = Prisma.ReviewNoteGetPayload<{ include: typeof noteInclude }>;

const ACTIVITY_PER_SOURCE = 10;

export function createReportsRepository(prisma: PrismaClient) {
  return {
    // --- Dashboard ---

    /** KPI counts and the pipeline, in parallel; each is a single COUNT / GROUP BY. */
    async counts(scope: TenantScope) {
      const [openJobs, invitesSent, inProgress, completed, awaitingReview, byStatus] =
        await Promise.all([
          prisma.job.count({ where: scoped(scope, { status: 'OPEN' as const }) }),
          prisma.application.count({
            where: scoped(scope, { invites: { some: { sentAt: { not: null } } } }),
          }),
          prisma.interviewSession.count({
            where: scoped(scope, { status: { in: ['ACTIVE' as const, 'PAUSED' as const] } }),
          }),
          prisma.interviewSession.count({
            where: scoped(scope, { status: 'COMPLETED' as const }),
          }),
          prisma.application.count({ where: scoped(scope, AWAITING_REVIEW) }),
          prisma.application.groupBy({
            by: ['status'],
            where: scoped(scope),
            _count: { _all: true },
          }),
        ]);
      return { openJobs, invitesSent, inProgress, completed, awaitingReview, byStatus };
    },

    /** Mean overall score of each application's newest evaluation, when that one completed. */
    async averageCurrentScore(scope: TenantScope) {
      const rows = await prisma.$queryRaw<{ avg: number | null; n: number }[]>`
        SELECT AVG(e."overallScore")::float AS avg, COUNT(*)::int AS n
        FROM (
          SELECT DISTINCT ON ("applicationId") "overallScore", "status"
          FROM "evaluations"
          WHERE "orgId" = ${scope.orgId}::uuid
          ORDER BY "applicationId", "createdAt" DESC
        ) e
        WHERE e."status" = 'COMPLETED' AND e."overallScore" IS NOT NULL`;
      return { average: rows[0]?.avg ?? null, count: rows[0]?.n ?? 0 };
    },

    /** The newest items of each activity source; the service merges them. */
    async recentActivity(scope: TenantScope) {
      const [sessions, evaluations, decisions] = await Promise.all([
        prisma.interviewSession.findMany({
          where: scoped(scope, {
            status: { in: ['COMPLETED' as const, 'ABANDONED' as const] },
            endedAt: { not: null },
          }),
          orderBy: { endedAt: 'desc' },
          take: ACTIVITY_PER_SOURCE,
          select: { status: true, endedAt: true, application: applicationRef },
        }),
        prisma.evaluation.findMany({
          where: scoped(scope, { status: 'COMPLETED' as const, completedAt: { not: null } }),
          orderBy: { completedAt: 'desc' },
          take: ACTIVITY_PER_SOURCE,
          select: { completedAt: true, recommendation: true, application: applicationRef },
        }),
        prisma.applicationDecision.findMany({
          where: scoped(scope),
          orderBy: { createdAt: 'desc' },
          take: ACTIVITY_PER_SOURCE,
          select: {
            createdAt: true,
            decision: true,
            decidedBy: { select: { name: true } },
            application: applicationRef,
          },
        }),
      ]);
      return { sessions, evaluations, decisions };
    },

    /** Open jobs with their per-status counts and awaiting-review counts. */
    async openJobsOverview(scope: TenantScope) {
      const openJob = { job: { status: 'OPEN' as const } };
      const [jobs, byJobStatus, awaiting] = await Promise.all([
        prisma.job.findMany({
          where: scoped(scope, { status: 'OPEN' as const }),
          orderBy: { updatedAt: 'desc' },
          select: {
            id: true,
            title: true,
            templates: { where: { status: 'APPROVED' }, select: { id: true }, take: 1 },
          },
        }),
        prisma.application.groupBy({
          by: ['jobId', 'status'],
          where: scoped(scope, openJob),
          _count: { _all: true },
        }),
        prisma.application.groupBy({
          by: ['jobId'],
          where: scoped(scope, { ...AWAITING_REVIEW, ...openJob }),
          _count: { _all: true },
        }),
      ]);
      return { jobs, byJobStatus, awaiting };
    },

    /** Awaiting review, longest waiting first. */
    async reviewQueue(scope: TenantScope, page: { skip: number; take: number }) {
      const where = scoped(scope, AWAITING_REVIEW);
      const [items, total] = await prisma.$transaction([
        prisma.application.findMany({
          where,
          orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
          include: reviewQueueInclude,
          ...page,
        }),
        prisma.application.count({ where }),
      ]);
      return { items, total };
    },

    // --- Job results ---

    findJobWithSkills(scope: TenantScope, jobId: string) {
      return prisma.job.findFirst({
        where: scoped(scope, { id: jobId }),
        select: {
          id: true,
          skills: {
            orderBy: [{ weight: 'desc' }, { position: 'asc' }],
            select: { id: true, name: true, weight: true, mustHave: true },
          },
        },
      });
    },

    /**
     * Every interviewed candidate of the job (a finished interview), with the newest evaluation.
     * Sorting by a skill score cannot be expressed in one query, so the service sorts and pages in
     * memory; a job's interviewed candidates are expected to stay in the hundreds.
     */
    listInterviewed(
      scope: TenantScope,
      jobId: string,
      filter: { status?: Prisma.ApplicationWhereInput['status'] },
    ) {
      return prisma.application.findMany({
        where: scoped(scope, {
          jobId,
          ...(filter.status ? { status: filter.status } : {}),
          sessions: { some: { status: { in: [...FINISHED_SESSION_STATUSES] } } },
        }),
        include: resultsInclude,
      });
    },

    // --- Candidate report ---

    findApplicationForReport(scope: TenantScope, id: string) {
      return prisma.application.findFirst({
        where: scoped(scope, { id }),
        select: {
          id: true,
          status: true,
          createdAt: true,
          candidate: { select: { id: true, firstName: true, lastName: true, email: true } },
          job: { select: { id: true, title: true, department: true, seniority: true } },
          decisions: { orderBy: { createdAt: 'desc' }, include: decisionInclude },
          reviewNotes: { orderBy: { createdAt: 'asc' }, include: noteInclude },
        },
      });
    },

    findCurrentEvaluation(scope: TenantScope, applicationId: string) {
      return prisma.evaluation.findFirst({
        where: scoped(scope, { applicationId }),
        orderBy: { createdAt: 'desc' },
        include: evaluationInclude,
      });
    },

    /** The given session, or the application's latest one, with transcript and events. */
    findSessionForReport(scope: TenantScope, applicationId: string, sessionId?: string) {
      return prisma.interviewSession.findFirst({
        where: scoped(scope, { applicationId, ...(sessionId ? { id: sessionId } : {}) }),
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          status: true,
          startedAt: true,
          endedAt: true,
          endReason: true,
          durationMinutes: true,
          elapsedSeconds: true,
          messages: {
            orderBy: { seq: 'asc' },
            select: {
              id: true,
              seq: true,
              role: true,
              content: true,
              isFollowUp: true,
              createdAt: true,
            },
          },
          events: {
            orderBy: { createdAt: 'asc' },
            select: { id: true, type: true, payload: true, createdAt: true },
          },
        },
      });
    },
  };
}

export type ReportsRepository = ReturnType<typeof createReportsRepository>;
