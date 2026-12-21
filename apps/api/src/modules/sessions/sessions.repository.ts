import type { Prisma } from '../../generated/prisma/client';
import { isUniqueViolation, type PrismaClient } from '../../lib/prisma';
import { scoped, type TenantScope } from '../../lib/tenant';

// Live interview sessions (F09). Every query is tenant-scoped; the candidate's org comes from
// their verified session cookie. State changes are guarded by the expected current status, so
// concurrent requests (two tabs, double clicks) cannot apply the same transition twice.

const sessionSelect = {
  id: true,
  orgId: true,
  applicationId: true,
  inviteId: true,
  templateId: true,
  status: true,
  durationMinutes: true,
  allowFollowUps: true,
  startedAt: true,
  endedAt: true,
  endReason: true,
  currentSectionId: true,
  currentQuestionId: true,
  elapsedSeconds: true,
  activeSince: true,
  lastActivityAt: true,
  nextSeq: true,
  messages: {
    orderBy: { seq: 'asc' },
    select: {
      seq: true,
      role: true,
      content: true,
      createdAt: true,
      templateQuestionId: true,
      isFollowUp: true,
    },
  },
} as const satisfies Prisma.InterviewSessionSelect;

export type SessionRow = Prisma.InterviewSessionGetPayload<{ select: typeof sessionSelect }>;

const templatePlanSelect = {
  id: true,
  sections: {
    orderBy: { order: 'asc' },
    select: {
      id: true,
      order: true,
      title: true,
      skillName: true,
      timeBudgetMinutes: true,
      questions: {
        orderBy: { order: 'asc' },
        select: {
          id: true,
          order: true,
          text: true,
          intent: true,
          expectedSignals: true,
          followUpHints: true,
        },
      },
    },
  },
} as const satisfies Prisma.InterviewTemplateSelect;

export type TemplatePlanRow = Prisma.InterviewTemplateGetPayload<{
  select: typeof templatePlanSelect;
}>;

/** What the interviewer and classifier prompts need besides the template and transcript. */
export interface TurnContext {
  jobTitle: string;
  seniority: 'JUNIOR' | 'MID' | 'SENIOR' | 'LEAD';
  language: string | null;
  resumeText: string | null;
}

/** Session changes saved together with an interviewer reply. */
export type ReplySessionUpdate =
  | { kind: 'MOVE'; currentSectionId: string; currentQuestionId: string }
  | { kind: 'STAY' }
  | {
      kind: 'COMPLETE';
      endReason: 'QUESTIONS_EXHAUSTED' | 'TIME_UP' | 'CANDIDATE_ENDED';
      elapsedSeconds: number;
    };

export interface StartSessionData {
  applicationId: string;
  inviteId: string;
  templateId: string;
  durationMinutes: number;
  allowFollowUps: boolean;
  currentSectionId: string;
  currentQuestionId: string;
}

/** Fields that put a session into its first ACTIVE stretch. */
function startedFields(now: Date) {
  return {
    status: 'ACTIVE' as const,
    startedAt: now,
    activeSince: now,
    lastActivityAt: now,
  };
}

export function createSessionsRepository(prisma: PrismaClient) {
  /** Moves the application into the interview (only from INVITED; other states are kept). */
  async function markApplicationInProgress(
    tx: Prisma.TransactionClient,
    scope: TenantScope,
    applicationId: string,
  ) {
    await tx.application.updateMany({
      where: scoped(scope, { id: applicationId, status: 'INVITED' as const }),
      data: { status: 'IN_PROGRESS' },
    });
  }

  /**
   * F09-S14 — the interview finished: its application IN_PROGRESS → COMPLETED, in the same
   * transaction as the session's completion (later statuses set by people are left alone).
   */
  async function markApplicationCompleted(
    tx: Prisma.TransactionClient,
    scope: TenantScope,
    sessionId: string,
  ) {
    const session = await tx.interviewSession.findFirst({
      where: scoped(scope, { id: sessionId }),
      select: { applicationId: true },
    });
    if (!session) return;
    await tx.application.updateMany({
      where: scoped(scope, { id: session.applicationId, status: 'IN_PROGRESS' as const }),
      data: { status: 'COMPLETED' },
    });
  }

  return {
    findByInvite(scope: TenantScope, inviteId: string): Promise<SessionRow | null> {
      return prisma.interviewSession.findFirst({
        where: scoped(scope, { inviteId }),
        select: sessionSelect,
      });
    },

    findById(scope: TenantScope, sessionId: string): Promise<SessionRow | null> {
      return prisma.interviewSession.findFirst({
        where: scoped(scope, { id: sessionId }),
        select: sessionSelect,
      });
    },

    /**
     * Sessions the timer job (S7) must look at: every ACTIVE one (warnings and time-up depend on
     * the live clock) and PAUSED ones inactive since `abandonCutoff`. Deliberately cross-tenant:
     * returns only ids and org ids, and every later read or write is scoped to that org. Paged by
     * id so a large backlog is processed in batches.
     */
    listForTimers(
      abandonCutoff: Date,
      page: { afterId?: string; limit: number },
    ): Promise<{ id: string; orgId: string }[]> {
      return prisma.interviewSession.findMany({
        where: {
          OR: [{ status: 'ACTIVE' }, { status: 'PAUSED', lastActivityAt: { lte: abandonCutoff } }],
          ...(page.afterId ? { id: { gt: page.afterId } } : {}),
        },
        orderBy: { id: 'asc' },
        take: page.limit,
        select: { id: true, orgId: true },
      });
    },

    /**
     * F09-S14 — COMPLETED sessions whose evaluation job is not queued yet (the inline queueing
     * failed or the process stopped first). Cross-tenant by design, like `listForTimers`: ids
     * and org ids only; each is then handled in its own tenant scope.
     */
    listUnqueuedEvaluations(limit: number): Promise<{ id: string; orgId: string }[]> {
      return prisma.interviewSession.findMany({
        where: { status: 'COMPLETED', evaluationQueuedAt: null },
        orderBy: { endedAt: 'asc' },
        take: limit,
        select: { id: true, orgId: true },
      });
    },

    /** Records that the evaluation job of a COMPLETED session was queued. */
    async markEvaluationQueued(scope: TenantScope, sessionId: string, now: Date): Promise<void> {
      await prisma.interviewSession.updateMany({
        where: scoped(scope, {
          id: sessionId,
          status: 'COMPLETED' as const,
          evaluationQueuedAt: null,
        }),
        data: { evaluationQueuedAt: now },
      });
    },

    /** `minutesLeft` of the time warnings already sent for a session. */
    async findWarningsSent(scope: TenantScope, sessionId: string): Promise<number[]> {
      const events = await prisma.sessionEvent.findMany({
        where: { sessionId, type: 'TIME_WARNING', session: scoped(scope) },
        select: { payload: true },
      });
      return events.flatMap(({ payload }) => {
        const minutes = (payload as { minutesLeft?: unknown } | null)?.minutesLeft;
        return typeof minutes === 'number' ? [minutes] : [];
      });
    },

    /** Records a remaining-time warning for a still-ACTIVE session (once per threshold). */
    async recordTimeWarning(
      scope: TenantScope,
      sessionId: string,
      minutesLeft: number,
      now: Date,
    ): Promise<boolean> {
      return prisma.$transaction(async (tx) => {
        const active = await tx.interviewSession.count({
          where: scoped(scope, { id: sessionId, status: 'ACTIVE' as const }),
        });
        if (active === 0) return false;
        const sent = await tx.sessionEvent.count({
          where: { sessionId, type: 'TIME_WARNING', payload: { equals: { minutesLeft } } },
        });
        if (sent > 0) return false;
        await tx.sessionEvent.create({
          data: { sessionId, type: 'TIME_WARNING', payload: { minutesLeft }, createdAt: now },
        });
        return true;
      });
    },

    /**
     * Ends an ACTIVE session without a closing message (time up or the candidate ending it, when
     * the closing reply could not be written). Returns false when it is no longer ACTIVE.
     */
    async endSession(
      scope: TenantScope,
      sessionId: string,
      end: { endReason: 'TIME_UP' | 'CANDIDATE_ENDED'; elapsedSeconds: number },
      now: Date,
    ): Promise<boolean> {
      return prisma.$transaction(async (tx) => {
        const { count } = await tx.interviewSession.updateMany({
          where: scoped(scope, { id: sessionId, status: 'ACTIVE' as const }),
          data: {
            status: 'COMPLETED',
            endReason: end.endReason,
            endedAt: now,
            activeSince: null,
            elapsedSeconds: end.elapsedSeconds,
          },
        });
        if (count === 0) return false;
        await markApplicationCompleted(tx, scope, sessionId);
        return true;
      });
    },

    /** The job's current APPROVED template (F08 keeps at most one). */
    findApprovedTemplate(scope: TenantScope, jobId: string): Promise<TemplatePlanRow | null> {
      return prisma.interviewTemplate.findFirst({
        where: scoped(scope, { jobId, status: 'APPROVED' as const }),
        orderBy: { version: 'desc' },
        select: templatePlanSelect,
      });
    },

    /** A session's template, whatever its status now (sessions keep the version they started on). */
    findTemplatePlan(scope: TenantScope, templateId: string): Promise<TemplatePlanRow | null> {
      return prisma.interviewTemplate.findFirst({
        where: scoped(scope, { id: templateId }),
        select: templatePlanSelect,
      });
    },

    async findJobSettings(scope: TenantScope, jobId: string) {
      const job = await prisma.job.findFirst({
        where: scoped(scope, { id: jobId }),
        select: { settings: { select: { durationMinutes: true, allowFollowUps: true } } },
      });
      return job?.settings ?? null;
    },

    /**
     * Creates the session already ACTIVE and moves the application to IN_PROGRESS, atomically.
     * Returns false when a session for this invite already exists (a concurrent start won).
     */
    async createStarted(scope: TenantScope, data: StartSessionData, now: Date): Promise<boolean> {
      try {
        await prisma.$transaction(async (tx) => {
          await tx.interviewSession.create({
            data: { orgId: scope.orgId, ...data, ...startedFields(now) },
          });
          await markApplicationInProgress(tx, scope, data.applicationId);
        });
        return true;
      } catch (err) {
        if (isUniqueViolation(err)) return false;
        throw err;
      }
    },

    /** NOT_STARTED → ACTIVE for a session created ahead of time. */
    async activate(
      scope: TenantScope,
      session: { id: string; applicationId: string },
      now: Date,
    ): Promise<void> {
      await prisma.$transaction(async (tx) => {
        const { count } = await tx.interviewSession.updateMany({
          where: scoped(scope, { id: session.id, status: 'NOT_STARTED' as const }),
          data: startedFields(now),
        });
        if (count > 0) await markApplicationInProgress(tx, scope, session.applicationId);
      });
    },

    /**
     * F09-S13 — stores a client telemetry event for a running (ACTIVE / PAUSED) session in this
     * tenant, unless the session already holds `cap` client events. Not candidate activity: the
     * inactivity clock is left alone. Returns whether it was stored.
     */
    async recordClientEvent(
      scope: TenantScope,
      sessionId: string,
      event: { type: 'TAB_HIDDEN' | 'TAB_VISIBLE' | 'PASTE'; payload: Prisma.InputJsonObject },
      cap: number,
      now: Date,
    ): Promise<boolean> {
      return prisma.$transaction(async (tx) => {
        const running = await tx.interviewSession.count({
          where: scoped(scope, {
            id: sessionId,
            status: { in: ['ACTIVE', 'PAUSED'] as ('ACTIVE' | 'PAUSED')[] },
          }),
        });
        if (running === 0) return false;
        const stored = await tx.sessionEvent.count({
          where: { sessionId, type: { in: ['TAB_HIDDEN', 'TAB_VISIBLE', 'PASTE'] } },
        });
        if (stored >= cap) return false;
        await tx.sessionEvent.create({
          data: { sessionId, type: event.type, payload: event.payload, createdAt: now },
        });
        return true;
      });
    },

    /** An ACTIVE session was opened again (refresh, new tab, reconnect). */
    async recordReconnect(scope: TenantScope, sessionId: string, now: Date): Promise<void> {
      await prisma.$transaction(async (tx) => {
        const { count } = await tx.interviewSession.updateMany({
          where: scoped(scope, { id: sessionId, status: 'ACTIVE' as const }),
          data: { lastActivityAt: now },
        });
        if (count > 0) {
          await tx.sessionEvent.create({
            data: { sessionId, type: 'RECONNECT', createdAt: now },
          });
        }
      });
    },

    /** PAUSED → ACTIVE: the clock runs again from `now`. */
    async resume(scope: TenantScope, sessionId: string, now: Date): Promise<void> {
      await prisma.$transaction(async (tx) => {
        const { count } = await tx.interviewSession.updateMany({
          where: scoped(scope, { id: sessionId, status: 'PAUSED' as const }),
          data: { status: 'ACTIVE', activeSince: now, lastActivityAt: now },
        });
        if (count > 0) {
          await tx.sessionEvent.create({ data: { sessionId, type: 'RESUMED', createdAt: now } });
        }
      });
    },

    async findTurnContext(scope: TenantScope, applicationId: string): Promise<TurnContext | null> {
      const app = await prisma.application.findFirst({
        where: scoped(scope, { id: applicationId }),
        select: {
          candidate: { select: { resumeText: true } },
          job: {
            select: { title: true, seniority: true, settings: { select: { language: true } } },
          },
        },
      });
      if (!app) return null;
      return {
        jobTitle: app.job.title,
        seniority: app.job.seniority,
        language: app.job.settings?.language ?? null,
        resumeText: app.candidate.resumeText,
      };
    },

    /**
     * Appends the candidate's answer at `expectedSeq`. Returns false when the session moved on
     * meanwhile (another tab answered, or it is no longer ACTIVE): optimistic lock on `nextSeq`.
     */
    async appendCandidateMessage(
      scope: TenantScope,
      message: {
        sessionId: string;
        expectedSeq: number;
        content: string;
        templateQuestionId: string | null;
      },
      now: Date,
    ): Promise<boolean> {
      return prisma.$transaction(async (tx) => {
        const { count } = await tx.interviewSession.updateMany({
          where: scoped(scope, {
            id: message.sessionId,
            nextSeq: message.expectedSeq,
            status: 'ACTIVE' as const,
          }),
          data: { nextSeq: { increment: 1 }, lastActivityAt: now },
        });
        if (count === 0) return false;
        await tx.sessionMessage.create({
          data: {
            sessionId: message.sessionId,
            seq: message.expectedSeq,
            role: 'CANDIDATE',
            content: message.content,
            templateQuestionId: message.templateQuestionId,
            createdAt: now,
          },
        });
        return true;
      });
    },

    /**
     * Saves an interviewer reply and the session change it implies (next question, or completion)
     * atomically, at `expectedSeq`. Returns false if another reply was saved first.
     */
    async saveReply(
      scope: TenantScope,
      reply: {
        sessionId: string;
        expectedSeq: number;
        content: string;
        templateQuestionId: string | null;
        isFollowUp: boolean;
        llmCallId: string | null;
        update: ReplySessionUpdate;
      },
      now: Date,
    ): Promise<boolean> {
      const { update } = reply;
      const sessionData: Prisma.InterviewSessionUncheckedUpdateManyInput = {
        nextSeq: { increment: 1 },
        lastActivityAt: now,
      };
      if (update.kind === 'MOVE') {
        sessionData.currentSectionId = update.currentSectionId;
        sessionData.currentQuestionId = update.currentQuestionId;
      } else if (update.kind === 'COMPLETE') {
        Object.assign(sessionData, {
          status: 'COMPLETED',
          endReason: update.endReason,
          endedAt: now,
          activeSince: null,
          elapsedSeconds: update.elapsedSeconds,
        });
      }
      return prisma.$transaction(async (tx) => {
        const { count } = await tx.interviewSession.updateMany({
          where: scoped(scope, {
            id: reply.sessionId,
            nextSeq: reply.expectedSeq,
            status: 'ACTIVE' as const,
          }),
          data: sessionData,
        });
        if (count === 0) return false;
        // Usage recording never blocks the model call, so the row may be missing: link only if present.
        const llmCallId =
          reply.llmCallId &&
          (await tx.llmCall.count({ where: scoped(scope, { id: reply.llmCallId }) })) > 0
            ? reply.llmCallId
            : null;
        await tx.sessionMessage.create({
          data: {
            sessionId: reply.sessionId,
            seq: reply.expectedSeq,
            role: 'INTERVIEWER',
            content: reply.content,
            templateQuestionId: reply.templateQuestionId,
            isFollowUp: reply.isFollowUp,
            llmCallId,
            createdAt: now,
          },
        });
        if (update.kind === 'COMPLETE') await markApplicationCompleted(tx, scope, reply.sessionId);
        return true;
      });
    },

    /**
     * Applies inactivity that should already have happened (see `catchUpInactivity`): pause as of
     * `pausedAt`, abandon as of `abandonedAt`. Timestamps are the due times, not now.
     */
    async applyInactivity(
      scope: TenantScope,
      sessionId: string,
      change: { pausedAt?: Date; abandonedAt?: Date; elapsedSeconds: number },
    ): Promise<void> {
      await prisma.$transaction(async (tx) => {
        if (change.pausedAt) {
          const { count } = await tx.interviewSession.updateMany({
            where: scoped(scope, { id: sessionId, status: 'ACTIVE' as const }),
            data: { status: 'PAUSED', activeSince: null, elapsedSeconds: change.elapsedSeconds },
          });
          if (count === 0) return;
          await tx.sessionEvent.create({
            data: {
              sessionId,
              type: 'PAUSED',
              payload: { reason: 'INACTIVITY' },
              createdAt: change.pausedAt,
            },
          });
        }
        if (change.abandonedAt) {
          await tx.interviewSession.updateMany({
            where: scoped(scope, {
              id: sessionId,
              status: { in: ['ACTIVE' as const, 'PAUSED' as const] },
            }),
            data: {
              status: 'ABANDONED',
              endReason: 'INACTIVITY',
              endedAt: change.abandonedAt,
              activeSince: null,
              elapsedSeconds: change.elapsedSeconds,
            },
          });
        }
      });
    },
  };
}

export type SessionsRepository = ReturnType<typeof createSessionsRepository>;
