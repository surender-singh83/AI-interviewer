import {
  EVALUATION_DISCLAIMER,
  interviewLanguageSchema,
  type Evaluation,
  type EvaluationErrorCode,
  type EvaluationEvidence,
  type OverrideSkillScoreRequest,
} from '@aiinterviewer/shared';

import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  ServiceUnavailableError,
} from '../../lib/errors';
import type { Logger } from '../../lib/logger';
import { tenantScope, type TenantScope } from '../../lib/tenant';
import type { AuthenticatedUser } from '../auth/auth.service';
import {
  LlmBudgetExceededError,
  LlmRefusedError,
  LlmUnavailableError,
  LlmUnusableAnswerError,
} from '../llm/llm.errors';
import type { LlmService } from '../llm/llm.service';
import { PROMPT_IDS } from '../llm/prompts';
import type {
  EvaluationSummaryInput,
  EvaluationSummaryOutput,
} from '../llm/prompts/evaluation-summary/v1';
import type { SkillScoreInput, SkillScoreOutput } from '../llm/prompts/skill-score/v1';

import { aggregateScores } from './evaluation.aggregate';
import { verifyEvidence } from './evaluation.evidence';
import {
  messageRef,
  segmentTranscript,
  type RubricForScoring,
  type SkillSegment,
  type TranscriptMessage,
} from './evaluation.segments';
import type { EvaluationAttempt, EvaluationJob, EvaluationQueue } from './evaluations.queue';
import type {
  EvaluationRow,
  EvaluationsRepository,
  SessionForEvaluation,
  SkillScoreData,
} from './evaluations.repository';

// F10 — evaluation pipeline (S7) and the recruiter API (S8). Per skill: segment the transcript
// (S2), score it with `skill-score` (S3), verify every quote (S4); then aggregate in code (S5) and
// summarise with `evaluation-summary` (S6). Scores are decision support only. Logs carry ids and
// counts, never transcript text, rationales or quotes.

/** Prompt limits (skill-score/v1 input schema). */
const MAX_QUESTIONS_PER_SKILL = 10;
const MAX_MESSAGES_PER_QUESTION = 40;

export const NOT_ENOUGH_EVIDENCE =
  'Not enough of the interview covered this skill to assess it, so it is not scored.';
export const EVIDENCE_NOT_VERIFIED =
  'The AI could not support its assessment with quotes found in the transcript, so this skill is not scored. ';
export const SUMMARY_INSUFFICIENT =
  'Too little of the interview could be assessed for an overall result. The hiring team should review the transcript.';

/** Skills where language or writing is the thing assessed, so grammar and fluency may count. */
const LANGUAGE_SKILL =
  /\b(english|spanish|french|german|hindi|language|languages|writing|written|copywriting|grammar|translation|proofreading)\b/i;
export const languageIsAssessed = (skillName: string) => LANGUAGE_SKILL.test(skillName);

const RETRYABLE: readonly EvaluationErrorCode[] = [
  'AI_UNAVAILABLE',
  'AI_UNUSABLE_ANSWER',
  'INTERNAL',
];

export function evaluationErrorCode(err: unknown): EvaluationErrorCode {
  if (err instanceof LlmBudgetExceededError) return 'AI_BUDGET_EXCEEDED';
  if (err instanceof LlmRefusedError) return 'AI_REFUSED';
  if (err instanceof LlmUnusableAnswerError) return 'AI_UNUSABLE_ANSWER';
  if (err instanceof LlmUnavailableError) return 'AI_UNAVAILABLE';
  return 'INTERNAL';
}

function rubricOf(session: SessionForEvaluation): RubricForScoring[] {
  return session.template.rubric.map((c) => ({
    id: c.id,
    skillId: c.skillId,
    skillName: c.skillName,
    description: c.description,
    level1: c.level1,
    level3: c.level3,
    level5: c.level5,
    weight: c.weight,
    mustHave: c.skill?.mustHave ?? false,
  }));
}

export function skillScoreInput(
  segment: SkillSegment,
  job: { title: string; seniority: SkillScoreInput['job']['seniority']; language: string | null },
): SkillScoreInput {
  const { criterion } = segment;
  return {
    job: { title: job.title, seniority: job.seniority },
    language: interviewLanguageSchema.catch('en').parse(job.language),
    skill: {
      name: criterion.skillName,
      description: criterion.description,
      level1: criterion.level1,
      level3: criterion.level3,
      level5: criterion.level5,
      languageIsAssessed: languageIsAssessed(criterion.skillName),
    },
    questions: segment.questions.slice(0, MAX_QUESTIONS_PER_SKILL).map((q) => ({
      text: q.text,
      intent: q.intent,
      expectedSignals: q.expectedSignals.slice(0, 10),
      messages: q.messages.slice(0, MAX_MESSAGES_PER_QUESTION).map((m) => ({
        ref: messageRef(m.seq),
        role: m.role as 'INTERVIEWER' | 'CANDIDATE',
        text: m.content,
      })),
    })),
  };
}

/** Candidate messages the model was shown for a skill (the only valid evidence sources). */
export function shownCandidateMessages(segment: SkillSegment): TranscriptMessage[] {
  return segment.questions
    .slice(0, MAX_QUESTIONS_PER_SKILL)
    .flatMap((q) => q.messages.slice(0, MAX_MESSAGES_PER_QUESTION))
    .filter((m) => m.role === 'CANDIDATE');
}

/**
 * What is wrong with the evidence of an answer: cited messages that are not candidate messages
 * shown to the model, quotes not found word for word, a score without quotes. Not a repair rule:
 * a model that keeps fabricating must not fail the whole evaluation, so the pipeline drops such
 * quotes (S4, `toSkillScoreData`). Used to measure evidence quality in evals and tests.
 */
export function checkSkillScore(output: SkillScoreOutput, shown: TranscriptMessage[]): string[] {
  const problems: string[] = [];
  const refs = new Set(shown.map((m) => messageRef(m.seq)));
  for (const e of output.evidence) {
    if (!refs.has(e.messageRef)) {
      problems.push(
        `evidence cites ${e.messageRef}, which is not a CANDIDATE message shown to you`,
      );
    }
  }
  const { rejected } = verifyEvidence(output.evidence, shown);
  if (rejected > 0) {
    problems.push(
      `${rejected} quote(s) are not word for word in the candidate's messages; copy quotes exactly`,
    );
  }
  if (output.score !== null && output.evidence.length === 0) {
    problems.push('give at least one quote supporting the score');
  }
  return problems;
}

/** Skill result from the model's answer, keeping only verified quotes (S4). */
export function toSkillScoreData(
  criterion: RubricForScoring,
  output: SkillScoreOutput | null,
  shown: TranscriptMessage[],
): SkillScoreData {
  const base = {
    rubricCriterionId: criterion.id,
    skillId: criterion.skillId,
    skillName: criterion.skillName,
    weight: criterion.weight,
    mustHave: criterion.mustHave,
  };
  if (!output) {
    return {
      ...base,
      score: null,
      confidence: null,
      rationale: NOT_ENOUGH_EVIDENCE,
      evidence: [],
      rejectedEvidence: 0,
    };
  }
  const { verified, rejected } = verifyEvidence(output.evidence, shown);
  if (output.score !== null && verified.length === 0) {
    // Every score must rest on verified evidence: without any, the skill is not scored.
    return {
      ...base,
      score: null,
      confidence: 'LOW',
      rationale: `${EVIDENCE_NOT_VERIFIED}${output.rationale}`,
      evidence: [],
      rejectedEvidence: rejected,
    };
  }
  return {
    ...base,
    score: output.score,
    confidence: output.confidence,
    rationale: output.rationale,
    evidence: verified,
    rejectedEvidence: rejected,
  };
}

export function toEvaluation(row: EvaluationRow): Evaluation {
  return {
    id: row.id,
    applicationId: row.applicationId,
    sessionId: row.sessionId,
    status: row.status,
    errorCode: row.errorCode as EvaluationErrorCode | null,
    overallScore: row.overallScore,
    aiOverallScore: row.aiOverallScore,
    recommendation: row.recommendation,
    aiRecommendation: row.aiRecommendation,
    insufficientData: row.insufficientData,
    summary: row.summary,
    strengths: row.strengths,
    concerns: row.concerns,
    disclaimer: EVALUATION_DISCLAIMER,
    modelVersion: row.modelVersion,
    promptVersion: row.promptVersion,
    requestedById: row.requestedById,
    startedAt: row.startedAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    skillScores: row.skillScores.map((s) => ({
      id: s.id,
      rubricCriterionId: s.rubricCriterionId,
      skillId: s.skillId,
      skillName: s.skillName,
      weight: s.weight,
      mustHave: s.mustHave,
      score: s.score,
      aiScore: s.aiScore,
      insufficientData: s.score === null,
      confidence: s.confidence,
      rationale: s.rationale,
      evidence: s.evidence as unknown as EvaluationEvidence[],
      rejectedEvidence: s.rejectedEvidence,
      overrides: s.overrides.map((o) => ({
        id: o.id,
        userId: o.userId,
        userName: o.user.name,
        oldScore: o.oldScore,
        newScore: o.newScore,
        reason: o.reason,
        createdAt: o.createdAt.toISOString(),
      })),
    })),
  };
}

export interface EvaluationsServiceDeps {
  repository: EvaluationsRepository;
  llm: LlmService;
  queue: Pick<EvaluationQueue, 'enqueue'>;
  logger: Logger;
  now?: () => Date;
}

export function createEvaluationsService({
  repository,
  llm,
  queue,
  logger,
  now = () => new Date(),
}: EvaluationsServiceDeps) {
  /** The evaluation a job should fill: its own (re-run) or the session's first (created here). */
  async function evaluationFor(scope: TenantScope, job: EvaluationJob, applicationId: string) {
    if (job.evaluationId) {
      const row = await repository.findEvaluationStatus(scope, job.evaluationId);
      return row && row.sessionId === job.sessionId ? row.id : null;
    }
    const latest = await repository.findLatestForSession(scope, job.sessionId);
    if (latest)
      return latest.status === 'PENDING' || latest.status === 'RUNNING' ? latest.id : null;
    const created = await repository.createPending(scope, {
      applicationId,
      sessionId: job.sessionId,
      requestedById: null,
    });
    return created.id;
  }

  async function scoreSkill(
    orgId: string,
    sessionId: string,
    segment: SkillSegment,
    job: Parameters<typeof skillScoreInput>[1],
  ): Promise<SkillScoreData> {
    if (!segment.covered) return toSkillScoreData(segment.criterion, null, []);
    const { data } = await llm.generateStructured<SkillScoreInput, SkillScoreOutput>(
      { orgId, interviewSessionId: sessionId },
      PROMPT_IDS.skillScore,
      skillScoreInput(segment, job),
    );
    const shown = shownCandidateMessages(segment);
    return toSkillScoreData(segment.criterion, data, shown);
  }

  async function summarise(
    orgId: string,
    sessionId: string,
    job: Parameters<typeof skillScoreInput>[1],
    skills: SkillScoreData[],
    overall: ReturnType<typeof aggregateScores>,
  ): Promise<EvaluationSummaryOutput> {
    if (overall.overallScore === null) {
      return { summary: SUMMARY_INSUFFICIENT, strengths: [], concerns: [] };
    }
    const { data } = await llm.generateStructured<EvaluationSummaryInput, EvaluationSummaryOutput>(
      { orgId, interviewSessionId: sessionId },
      PROMPT_IDS.evaluationSummary,
      {
        job: { title: job.title, seniority: job.seniority },
        language: interviewLanguageSchema.catch('en').parse(job.language),
        overall: {
          score: overall.overallScore,
          recommendation: overall.recommendation,
          insufficientData: overall.insufficientData,
        },
        skills: skills.slice(0, 20).map((s) => ({
          name: s.skillName,
          weight: s.weight,
          mustHave: s.mustHave,
          score: s.score,
          confidence: s.confidence,
          rationale: s.rationale,
        })),
      },
    );
    return data;
  }

  /** "skill-score@v1 evaluation-summary@v1" and the distinct models, for reproducibility. */
  function versions() {
    const prompts = [PROMPT_IDS.skillScore, PROMPT_IDS.evaluationSummary].map((id) =>
      llm.describe(id),
    );
    return {
      promptVersion: prompts.map((p) => `${p.id}@v${p.version}`).join(' '),
      modelVersion: [...new Set(prompts.map((p) => p.model))].join(' '),
    };
  }

  return {
    /**
     * Worker handler (S7). Idempotent: a job for an evaluation that is done, or held by another
     * worker, does nothing. Expected AI failures that may pass (unavailable, unusable answer) are
     * retried by the queue; on the last attempt, or for failures that will not pass (refusal,
     * budget), the evaluation is marked FAILED with the reason.
     */
    async runEvaluation(job: EvaluationJob, attempt: EvaluationAttempt): Promise<void> {
      const scope = tenantScope(job.orgId);
      const session = await repository.findSessionForEvaluation(scope, job.sessionId);
      if (!session) return;
      const evaluationId = await evaluationFor(scope, job, session.applicationId);
      if (!evaluationId) return;
      if (!(await repository.claim(scope, evaluationId, now()))) return;

      const fail = async (errorCode: EvaluationErrorCode) => {
        await repository.markFailed(scope, evaluationId, errorCode, now());
        logger.warn({ evaluationId, sessionId: session.id, errorCode }, 'Evaluation failed');
      };
      if (session.status !== 'COMPLETED' && session.status !== 'ABANDONED') {
        await fail('SESSION_NOT_FINISHED');
        return;
      }
      const rubric = rubricOf(session);
      if (rubric.length === 0) {
        await fail('NO_RUBRIC');
        return;
      }

      const jobInfo = {
        title: session.application.job.title,
        seniority: session.application.job.seniority,
        language: session.application.job.settings?.language ?? null,
      };
      try {
        const segments = segmentTranscript({
          rubric,
          sections: session.template.sections,
          messages: session.messages,
        });
        // One skill at a time: keeps rate limits and cost predictable.
        const skills: SkillScoreData[] = [];
        for (const segment of segments) {
          skills.push(await scoreSkill(job.orgId, session.id, segment, jobInfo));
        }
        const overall = aggregateScores(skills);
        const summary = await summarise(job.orgId, session.id, jobInfo, skills, overall);
        const stored = await repository.complete(
          scope,
          evaluationId,
          {
            overallScore: overall.overallScore,
            recommendation: overall.recommendation,
            insufficientData: overall.insufficientData,
            summary: summary.summary,
            strengths: summary.strengths,
            concerns: summary.concerns,
            ...versions(),
            skillScores: skills,
          },
          now(),
        );
        logger.info(
          {
            evaluationId,
            sessionId: session.id,
            skills: skills.length,
            scored: skills.filter((s) => s.score !== null).length,
            rejectedEvidence: skills.reduce((n, s) => n + s.rejectedEvidence, 0),
            insufficientData: overall.insufficientData,
            stored,
          },
          'Evaluation completed',
        );
      } catch (err) {
        const errorCode = evaluationErrorCode(err);
        if (RETRYABLE.includes(errorCode) && !attempt.finalAttempt) {
          await repository.release(scope, evaluationId);
          logger.warn({ evaluationId, errorCode }, 'Evaluation attempt failed; will retry');
          throw err;
        }
        await fail(errorCode);
        if (errorCode === 'INTERNAL') throw err; // let the worker log the unexpected crash
      }
    },

    /** The application's current (newest) evaluation. */
    async getForApplication(scope: TenantScope, applicationId: string): Promise<Evaluation> {
      if (!(await repository.findApplication(scope, applicationId))) {
        throw new NotFoundError('Application not found');
      }
      const row = await repository.findCurrentForApplication(scope, applicationId);
      if (!row) throw new NotFoundError('This application has no evaluation yet');
      return toEvaluation(row);
    },

    /**
     * Re-runs the evaluation of the latest interview (e.g. after a prompt update), as a new
     * evaluation; earlier ones stay as history. Also how a recruiter evaluates an abandoned
     * interview, which is never evaluated automatically.
     */
    async rerun(
      user: AuthenticatedUser,
      scope: TenantScope,
      applicationId: string,
    ): Promise<Evaluation> {
      if (!(await repository.findApplication(scope, applicationId))) {
        throw new NotFoundError('Application not found');
      }
      const session = await repository.findLatestSession(scope, applicationId);
      if (!session || (session.status !== 'COMPLETED' && session.status !== 'ABANDONED')) {
        throw new ConflictError('There is no finished interview to evaluate', {
          reason: 'NO_FINISHED_INTERVIEW',
        });
      }
      const latest = await repository.findLatestForSession(scope, session.id);
      if (latest && (latest.status === 'PENDING' || latest.status === 'RUNNING')) {
        throw new ConflictError('An evaluation is already running for this interview', {
          reason: 'EVALUATION_IN_PROGRESS',
        });
      }
      const created = await repository.createPending(scope, {
        applicationId,
        sessionId: session.id,
        requestedById: user.id,
      });
      try {
        await queue.enqueue({
          orgId: scope.orgId,
          sessionId: session.id,
          evaluationId: created.id,
        });
      } catch (err) {
        await repository.deletePending(scope, created.id);
        logger.warn(
          { evaluationId: created.id, reason: err instanceof Error ? err.name : 'unknown' },
          'Could not queue evaluation re-run',
        );
        throw new ServiceUnavailableError('Could not start the evaluation. Please try again.');
      }
      logger.info({ evaluationId: created.id, sessionId: session.id }, 'Evaluation re-run queued');
      return toEvaluation(created);
    },

    /**
     * A recruiter changes a skill score with a reason (S8). Audited (ScoreOverride: who, when,
     * old and new score, why); the overall score and recommendation are recomputed in code. Only
     * the current evaluation can be changed.
     */
    async override(
      user: AuthenticatedUser,
      scope: TenantScope,
      skillScoreId: string,
      body: OverrideSkillScoreRequest,
    ): Promise<Evaluation> {
      const skillScore = await repository.findSkillScore(scope, skillScoreId);
      if (!skillScore) throw new NotFoundError('Skill score not found');
      const { evaluation } = skillScore;
      const current = await repository.findCurrentForApplication(scope, evaluation.applicationId);
      if (evaluation.status !== 'COMPLETED' || current?.id !== evaluation.id) {
        throw new ConflictError('Only the current, completed evaluation can be changed', {
          reason: 'EVALUATION_NOT_CURRENT',
        });
      }
      if (skillScore.score === body.score) {
        throw new BadRequestError('The new score is the same as the current one');
      }
      const applied = await repository.applyOverride(scope, {
        skillScoreId,
        evaluationId: evaluation.id,
        userId: user.id,
        oldScore: skillScore.score,
        newScore: body.score,
        reason: body.reason,
        recompute: (skills) => {
          const { overallScore, recommendation, insufficientData } = aggregateScores(skills);
          return { overallScore, recommendation, insufficientData };
        },
      });
      if (!applied) {
        throw new ConflictError('The score was changed meanwhile; reload and try again', {
          reason: 'SCORE_CHANGED',
        });
      }
      logger.info(
        { evaluationId: evaluation.id, skillScoreId, userId: user.id },
        'Skill score overridden',
      );
      return toEvaluation((await repository.findById(scope, evaluation.id))!);
    },
  };
}

export type EvaluationsService = ReturnType<typeof createEvaluationsService>;
