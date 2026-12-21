import type { EvaluationErrorCode, Recommendation, ScoreConfidence } from '@aiinterviewer/shared';

import type { Prisma } from '../../generated/prisma/client';
import type { PrismaClient } from '../../lib/prisma';
import { scoped, type TenantScope } from '../../lib/tenant';

import type { VerifiedEvidence } from './evaluation.evidence';

// F10 data access. Every query is tenant-scoped: evaluations by `orgId`, skill scores and
// overrides through their evaluation. Rationales and quotes are transcript-derived PII.

const sessionForEvaluationSelect = {
  id: true,
  applicationId: true,
  status: true,
  application: {
    select: {
      status: true,
      job: {
        select: { title: true, seniority: true, settings: { select: { language: true } } },
      },
    },
  },
  template: {
    select: {
      sections: {
        orderBy: { order: 'asc' },
        select: {
          id: true,
          order: true,
          skillId: true,
          skillName: true,
          questions: {
            orderBy: { order: 'asc' },
            select: { id: true, order: true, text: true, intent: true, expectedSignals: true },
          },
        },
      },
      rubric: {
        orderBy: [{ weight: 'desc' }, { skillName: 'asc' }],
        select: {
          id: true,
          skillId: true,
          skillName: true,
          description: true,
          level1: true,
          level3: true,
          level5: true,
          weight: true,
          skill: { select: { mustHave: true } },
        },
      },
    },
  },
  messages: {
    orderBy: { seq: 'asc' },
    select: { id: true, seq: true, role: true, content: true, templateQuestionId: true },
  },
} as const satisfies Prisma.InterviewSessionSelect;

export type SessionForEvaluation = Prisma.InterviewSessionGetPayload<{
  select: typeof sessionForEvaluationSelect;
}>;

export const evaluationInclude = {
  skillScores: {
    orderBy: [{ weight: 'desc' }, { skillName: 'asc' }],
    include: {
      overrides: {
        orderBy: { createdAt: 'asc' },
        include: { user: { select: { name: true } } },
      },
    },
  },
} as const satisfies Prisma.EvaluationInclude;

export type EvaluationRow = Prisma.EvaluationGetPayload<{ include: typeof evaluationInclude }>;

export interface SkillScoreData {
  rubricCriterionId: string;
  skillId: string | null;
  skillName: string;
  weight: number;
  mustHave: boolean;
  score: number | null;
  confidence: ScoreConfidence | null;
  rationale: string;
  evidence: VerifiedEvidence[];
  rejectedEvidence: number;
}

export interface EvaluationResult {
  overallScore: number | null;
  recommendation: Recommendation | null;
  insufficientData: boolean;
  summary: string | null;
  strengths: string[];
  concerns: string[];
  modelVersion: string;
  promptVersion: string;
  skillScores: SkillScoreData[];
}

/** A RUNNING evaluation whose worker died (no heartbeat for this long) may be claimed again. */
export const STALE_RUN_MS = 15 * 60_000;

export function createEvaluationsRepository(prisma: PrismaClient) {
  return {
    findSessionForEvaluation(scope: TenantScope, sessionId: string) {
      return prisma.interviewSession.findFirst({
        where: scoped(scope, { id: sessionId }),
        select: sessionForEvaluationSelect,
      });
    },

    findEvaluationStatus(scope: TenantScope, id: string) {
      return prisma.evaluation.findFirst({
        where: scoped(scope, { id }),
        select: { id: true, sessionId: true, status: true },
      });
    },

    /** Any evaluation of the session, newest first (the automatic run checks it is the first). */
    findLatestForSession(scope: TenantScope, sessionId: string) {
      return prisma.evaluation.findFirst({
        where: scoped(scope, { sessionId }),
        orderBy: { createdAt: 'desc' },
        select: { id: true, status: true },
      });
    },

    createPending(
      scope: TenantScope,
      data: { applicationId: string; sessionId: string; requestedById: string | null },
    ) {
      return prisma.evaluation.create({
        data: { orgId: scope.orgId, ...data, status: 'PENDING' },
        include: evaluationInclude,
      });
    },

    /** Removes a PENDING evaluation that could not be queued (re-run with Redis down). */
    async deletePending(scope: TenantScope, id: string) {
      await prisma.evaluation.deleteMany({
        where: scoped(scope, { id, status: 'PENDING' as const }),
      });
    },

    /** PENDING (or abandoned RUNNING) → RUNNING. False when another worker has it or it is done. */
    async claim(scope: TenantScope, id: string, now: Date): Promise<boolean> {
      const { count } = await prisma.evaluation.updateMany({
        where: scoped(scope, {
          id,
          OR: [
            { status: 'PENDING' as const },
            {
              status: 'RUNNING' as const,
              startedAt: { lt: new Date(now.getTime() - STALE_RUN_MS) },
            },
          ],
        }),
        data: { status: 'RUNNING', startedAt: now, errorCode: null },
      });
      return count === 1;
    },

    /** RUNNING → PENDING, so the next attempt can claim it. */
    async release(scope: TenantScope, id: string) {
      await prisma.evaluation.updateMany({
        where: scoped(scope, { id, status: 'RUNNING' as const }),
        data: { status: 'PENDING' },
      });
    },

    async markFailed(scope: TenantScope, id: string, errorCode: EvaluationErrorCode, now: Date) {
      await prisma.evaluation.updateMany({
        where: scoped(scope, { id, status: { in: ['PENDING' as const, 'RUNNING' as const] } }),
        data: { status: 'FAILED', errorCode, completedAt: now },
      });
    },

    /**
     * Stores the result and moves the application COMPLETED → EVALUATED, in one transaction. A
     * status a person already set (rejected, advanced …) is left alone. False if the evaluation
     * was no longer RUNNING (nothing stored).
     */
    complete(scope: TenantScope, id: string, result: EvaluationResult, now: Date) {
      return prisma.$transaction(async (tx) => {
        const evaluation = await tx.evaluation.findFirst({
          where: scoped(scope, { id, status: 'RUNNING' as const }),
          select: { applicationId: true, session: { select: { status: true } } },
        });
        if (!evaluation) return false;
        await tx.skillScore.deleteMany({ where: { evaluationId: id } });
        await tx.skillScore.createMany({
          data: result.skillScores.map((s) => ({
            evaluationId: id,
            rubricCriterionId: s.rubricCriterionId,
            skillId: s.skillId,
            skillName: s.skillName,
            weight: s.weight,
            mustHave: s.mustHave,
            score: s.score,
            aiScore: s.score,
            confidence: s.confidence,
            rationale: s.rationale,
            evidence: s.evidence as unknown as Prisma.InputJsonValue,
            rejectedEvidence: s.rejectedEvidence,
          })),
        });
        await tx.evaluation.update({
          where: { id },
          data: {
            status: 'COMPLETED',
            errorCode: null,
            overallScore: result.overallScore,
            aiOverallScore: result.overallScore,
            recommendation: result.recommendation,
            aiRecommendation: result.recommendation,
            insufficientData: result.insufficientData,
            summary: result.summary,
            strengths: result.strengths,
            concerns: result.concerns,
            modelVersion: result.modelVersion,
            promptVersion: result.promptVersion,
            completedAt: now,
          },
        });
        if (evaluation.session.status === 'COMPLETED') {
          await tx.application.updateMany({
            where: scoped(scope, { id: evaluation.applicationId, status: 'COMPLETED' as const }),
            data: { status: 'EVALUATED' },
          });
        }
        return true;
      });
    },

    findApplication(scope: TenantScope, applicationId: string) {
      return prisma.application.findFirst({
        where: scoped(scope, { id: applicationId }),
        select: { id: true },
      });
    },

    /** The application's most recent interview attempt. */
    findLatestSession(scope: TenantScope, applicationId: string) {
      return prisma.interviewSession.findFirst({
        where: scoped(scope, { applicationId }),
        orderBy: { createdAt: 'desc' },
        select: { id: true, status: true },
      });
    },

    /** The current evaluation of an application: the newest one. */
    findCurrentForApplication(scope: TenantScope, applicationId: string) {
      return prisma.evaluation.findFirst({
        where: scoped(scope, { applicationId }),
        orderBy: { createdAt: 'desc' },
        include: evaluationInclude,
      });
    },

    findById(scope: TenantScope, id: string) {
      return prisma.evaluation.findFirst({
        where: scoped(scope, { id }),
        include: evaluationInclude,
      });
    },

    /** A skill score with its evaluation (tenant-scoped through the evaluation). */
    findSkillScore(scope: TenantScope, id: string) {
      return prisma.skillScore.findFirst({
        where: { id, evaluation: scoped(scope) },
        select: {
          id: true,
          score: true,
          evaluation: { select: { id: true, applicationId: true, status: true } },
        },
      });
    },

    /**
     * Records the override (audit), sets the new score and stores the recomputed overall result,
     * in one transaction. `recompute` gets every skill of the evaluation with the new score.
     * False when the score changed meanwhile (optimistic check on the old value).
     */
    applyOverride(
      scope: TenantScope,
      args: {
        skillScoreId: string;
        evaluationId: string;
        userId: string;
        oldScore: number | null;
        newScore: number;
        reason: string;
        recompute: (skills: { weight: number; mustHave: boolean; score: number | null }[]) => {
          overallScore: number | null;
          recommendation: Recommendation | null;
          insufficientData: boolean;
        };
      },
    ) {
      return prisma.$transaction(async (tx) => {
        const { count } = await tx.skillScore.updateMany({
          where: {
            id: args.skillScoreId,
            score: args.oldScore,
            evaluation: scoped(scope, { id: args.evaluationId, status: 'COMPLETED' as const }),
          },
          data: { score: args.newScore },
        });
        if (count !== 1) return false;
        await tx.scoreOverride.create({
          data: {
            skillScoreId: args.skillScoreId,
            userId: args.userId,
            oldScore: args.oldScore,
            newScore: args.newScore,
            reason: args.reason,
          },
        });
        const skills = await tx.skillScore.findMany({
          where: { evaluationId: args.evaluationId },
          select: { weight: true, mustHave: true, score: true },
        });
        const overall = args.recompute(skills);
        await tx.evaluation.update({ where: { id: args.evaluationId }, data: overall });
        return true;
      });
    },
  };
}

export type EvaluationsRepository = ReturnType<typeof createEvaluationsRepository>;
