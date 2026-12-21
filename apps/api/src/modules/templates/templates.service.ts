import {
  DEFAULT_INTERVIEW_SETTINGS,
  type ApproveTemplateRequest,
  type RegenerateQuestionRequest,
  type Template,
  type TemplateErrorCode,
  type TemplateListItem,
  type TemplateStatus,
  type TemplateStatusResponse,
  type UpdateTemplateRequest,
} from '@aiinterviewer/shared';

import { ConflictError, NotFoundError } from '../../lib/errors';
import type { Logger } from '../../lib/logger';
import { tenantScope, type TenantScope } from '../../lib/tenant';
import {
  LlmBudgetExceededError,
  LlmRefusedError,
  LlmUnavailableError,
  LlmUnusableAnswerError,
} from '../llm/llm.errors';
import type { LlmService } from '../llm/llm.service';
import { PROMPT_IDS } from '../llm/prompts';
import type { InterviewPlanInput, InterviewPlanOutput } from '../llm/prompts/interview-plan/v1';
import type {
  QuestionComplianceInput,
  QuestionComplianceOutput,
} from '../llm/prompts/question-compliance/v1';

import type {
  QuestionRegenerateInput,
  QuestionRegenerateOutput,
} from '../llm/prompts/question-regenerate/v1';

import {
  applyComplianceFlags,
  buildComplianceInput,
  checkComplianceAnswer,
  complianceFlagsFor,
  type ContentQuestion,
} from './templates.compliance';
import {
  applyEdit,
  approvalProblems,
  flaggedQuestionCount,
  storedFlags,
  type StoredQuestion,
} from './templates.edit';
import {
  buildPlanInput,
  checkPlan,
  keySkills,
  toTemplateContent,
  type TemplateContent,
} from './templates.plan';
import type { TemplateGenerationJob, TemplateQueue } from './templates.queue';
import type {
  TemplateDetailRow,
  TemplateListRow,
  TemplatesRepository,
  TemplateStatusRow,
} from './templates.repository';

/**
 * A generation still GENERATING after this long is treated as lost (worker crash, Redis flushed)
 * and no longer blocks a new one. Well above the LLM timeout × retries.
 */
export const STALE_GENERATION_MS = 15 * 60 * 1000;

export interface TemplatesServiceDeps {
  repository: TemplatesRepository;
  llm: Pick<LlmService, 'generateStructured'>;
  queue: Pick<TemplateQueue, 'enqueue'>;
  logger: Logger;
  now?: () => Date;
}

type JobForGeneration = NonNullable<
  Awaited<ReturnType<TemplatesRepository['findJobForGeneration']>>
>;

/** Why a job cannot get a plan right now, or null when it can. */
function notReadyReason(job: Pick<JobForGeneration, 'status' | 'skills'>): string | null {
  if (job.status === 'ARCHIVED')
    return 'Archived jobs are read-only. Unarchive the job to edit it.';
  if (job.skills.length === 0) {
    return 'Add at least one skill first; the interview plan is built from them.';
  }
  return null;
}

/** Failure kind stored on the template; safe to show (the UI maps it to a message). */
export function generationErrorCode(err: unknown): TemplateErrorCode {
  if (err instanceof LlmBudgetExceededError) return 'AI_BUDGET_EXCEEDED';
  if (err instanceof LlmRefusedError) return 'AI_REFUSED';
  if (err instanceof LlmUnusableAnswerError) return 'AI_UNUSABLE_ANSWER';
  if (err instanceof LlmUnavailableError) return 'AI_UNAVAILABLE';
  return 'INTERNAL';
}

export function toTemplateStatus(row: TemplateStatusRow): TemplateStatusResponse {
  return {
    id: row.id,
    jobId: row.jobId,
    version: row.version,
    status: row.status,
    errorCode: row.errorCode as TemplateErrorCode | null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toTemplateListItem(row: TemplateListRow): TemplateListItem {
  const { sections, approvedAt, ...status } = row;
  return {
    ...toTemplateStatus(status),
    approvedAt: approvedAt?.toISOString() ?? null,
    sectionCount: sections.length,
    questionCount: sections.reduce((n, s) => n + s._count.questions, 0),
  };
}

export function toTemplate(row: TemplateDetailRow): Template {
  return {
    ...toTemplateStatus(row),
    approvedAt: row.approvedAt?.toISOString() ?? null,
    approvedById: row.approvedById,
    sections: row.sections.map((s) => ({
      id: s.id,
      order: s.order,
      skillId: s.skillId,
      skillName: s.skillName,
      title: s.title,
      timeBudgetMinutes: s.timeBudgetMinutes,
      questions: s.questions.map((q) => ({
        id: q.id,
        order: q.order,
        text: q.text,
        intent: q.intent,
        difficulty: q.difficulty,
        expectedSignals: q.expectedSignals,
        followUpHints: q.followUpHints,
        isAiGenerated: q.isAiGenerated,
        editedByUser: q.editedByUser,
        complianceFlags: storedFlags(q.complianceFlags),
      })),
    })),
    rubric: row.rubric.map((c) => ({
      id: c.id,
      skillId: c.skillId,
      skillName: c.skillName,
      description: c.description,
      level1: c.level1,
      level3: c.level3,
      level5: c.level5,
      weight: c.weight,
    })),
  };
}

const NOT_EDITABLE: Record<Exclude<TemplateStatus, 'DRAFT'>, string> = {
  GENERATING: 'This plan is still being generated.',
  FAILED: 'Generation failed for this version; generate a new plan.',
  APPROVED: 'Approved templates are locked. Create a new draft from it to make changes.',
  SUPERSEDED: 'This version was replaced by a newer approved one and is locked.',
};

/** Only drafts can change (approved versions are immutable); 409 otherwise. */
function assertDraft(template: { status: TemplateStatus }) {
  if (template.status !== 'DRAFT') throw new ConflictError(NOT_EDITABLE[template.status]);
}

const changedMeanwhile = () =>
  new ConflictError('The template was changed by someone else. Reload and try again.');

const sameText = (a: string, b: string) =>
  a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase();

/** Interview templates (F08). Every call is pinned to a tenant scope. */
export function createTemplatesService({
  repository,
  llm,
  queue,
  logger,
  now = () => new Date(),
}: TemplatesServiceDeps) {
  /**
   * Second pass (F08-S5): the rule list plus the AI review flag questions that touch protected
   * characteristics. Failures propagate like plan failures, so no draft is stored unchecked.
   */
  async function reviewCompliance(orgId: string, jobTitle: string, content: TemplateContent) {
    const input = buildComplianceInput(jobTitle, content);
    const { data } = await llm.generateStructured<
      QuestionComplianceInput,
      QuestionComplianceOutput
    >({ orgId }, PROMPT_IDS.questionCompliance, input, {
      check: (answer) => checkComplianceAnswer(answer, input),
    });
    return applyComplianceFlags(content, data);
  }

  /** Same two-layer review for edited or regenerated questions; sets their flags in place. */
  async function reviewQuestions<Q extends ContentQuestion & { complianceFlags: unknown }>(
    orgId: string,
    jobTitle: string,
    questions: Q[],
  ) {
    if (questions.length === 0) return;
    const input = buildComplianceInput(jobTitle, { sections: [{ questions }] });
    const { data } = await llm.generateStructured<
      QuestionComplianceInput,
      QuestionComplianceOutput
    >({ orgId }, PROMPT_IDS.questionCompliance, input, {
      check: (answer) => checkComplianceAnswer(answer, input),
    });
    complianceFlagsFor(questions, data).forEach((flags, i) => {
      questions[i]!.complianceFlags = flags;
    });
  }

  async function loadTemplate(scope: TenantScope, id: string) {
    const template = await repository.findDetail(scope, id);
    if (!template) throw new NotFoundError('Template not found');
    return template;
  }

  /** The template's job (always present: templates are deleted with their job). */
  async function loadJob(scope: TenantScope, jobId: string) {
    const job = await repository.findJobForGeneration(scope, jobId);
    if (!job) throw new NotFoundError('Job not found');
    return job;
  }

  /** A draft whose job can still be edited. */
  async function loadEditable(scope: TenantScope, id: string) {
    const template = await loadTemplate(scope, id);
    assertDraft(template);
    const job = await loadJob(scope, template.jobId);
    if (job.status === 'ARCHIVED') {
      throw new ConflictError('Archived jobs are read-only. Unarchive the job to edit it.');
    }
    return { template, job };
  }

  return {
    /**
     * Starts generating a new plan version (F08-S4): reserves a GENERATING row and queues the
     * work. The HTTP request returns at once; poll `getStatus` until DRAFT or FAILED.
     */
    async startGeneration(
      scope: TenantScope,
      jobId: string,
      userId: string | null,
    ): Promise<TemplateStatusResponse> {
      const job = await repository.findJobForGeneration(scope, jobId);
      if (!job) throw new NotFoundError('Job not found');
      const reason = notReadyReason(job);
      if (reason) throw new ConflictError(reason);

      const running = await repository.findGenerating(scope, jobId);
      if (running) {
        if (now().getTime() - running.updatedAt.getTime() < STALE_GENERATION_MS) {
          throw new ConflictError('An interview plan is already being generated for this job.');
        }
        await repository.markFailed(scope, running.id, 'INTERNAL');
        logger.warn({ jobId, templateId: running.id }, 'Stale template generation marked failed');
      }

      const template = await repository.createGenerating(scope, { jobId, createdById: userId });
      try {
        await queue.enqueue({ orgId: scope.orgId, templateId: template.id });
      } catch (err) {
        // Without a queued job the row would stay GENERATING and block the job; fail it now.
        await repository.markFailed(scope, template.id, 'INTERNAL');
        throw err;
      }
      return toTemplateStatus(template);
    },

    /**
     * Worker side: generates the plan for a GENERATING template and stores it as DRAFT, or
     * records why it failed. Safe to run twice for the same job.
     */
    async runGeneration({ orgId, templateId }: TemplateGenerationJob): Promise<void> {
      const scope = tenantScope(orgId);
      const template = await repository.findStatus(scope, templateId);
      if (template?.status !== 'GENERATING') return;

      const job = await repository.findJobForGeneration(scope, template.jobId);
      if (!job || notReadyReason(job)) {
        await repository.markFailed(scope, templateId, 'JOB_NOT_READY');
        return;
      }

      try {
        const skills = keySkills(job);
        const input = buildPlanInput(job, skills);
        const { data, llmCallId, repaired } = await llm.generateStructured<
          InterviewPlanInput,
          InterviewPlanOutput
        >({ orgId }, PROMPT_IDS.interviewPlan, input, {
          check: (plan) => checkPlan(plan, input),
        });
        const content = await reviewCompliance(orgId, job.title, toTemplateContent(data, skills));
        const stored = await repository.completeDraft(scope, templateId, {
          generatedByLlmCallId: llmCallId,
          content,
        });
        const flagged = content.sections
          .flatMap((s) => s.questions)
          .filter((q) => q.complianceFlags.length).length;
        logger.info(
          {
            jobId: job.id,
            templateId,
            version: template.version,
            repaired,
            flagged,
            stored: !!stored,
          },
          'Interview template generated',
        );
      } catch (err) {
        const errorCode = generationErrorCode(err);
        await repository.markFailed(scope, templateId, errorCode);
        logger.warn(
          { jobId: job.id, templateId, errorCode },
          'Interview template generation failed',
        );
        // Expected AI failures are fully handled; let the worker log anything unexpected.
        if (errorCode === 'INTERNAL') throw err;
      }
    },

    async getStatus(scope: TenantScope, id: string): Promise<TemplateStatusResponse> {
      const template = await repository.findStatus(scope, id);
      if (!template) throw new NotFoundError('Template not found');
      return toTemplateStatus(template);
    },

    /** All versions of a job's template, newest first. */
    async listForJob(scope: TenantScope, jobId: string): Promise<TemplateListItem[]> {
      await loadJob(scope, jobId);
      return (await repository.listForJob(scope, jobId)).map(toTemplateListItem);
    },

    async get(scope: TenantScope, id: string): Promise<Template> {
      return toTemplate(await loadTemplate(scope, id));
    },

    /**
     * Edits a DRAFT (F08-S6). Changed or new questions get the compliance review again before
     * anything is stored; if the review is unavailable the edit fails (503) and nothing changes.
     */
    async update(scope: TenantScope, id: string, input: UpdateTemplateRequest): Promise<Template> {
      const { template, job } = await loadEditable(scope, id);
      const edit = applyEdit(template, input, job.skills);
      await reviewQuestions(scope.orgId, job.title, edit.needsReview);
      const row = await repository.replaceDraftContent(scope, id, {
        sections: edit.sections,
        rubric: edit.rubric,
      });
      if (!row) throw changedMeanwhile();
      logger.info(
        { templateId: id, reviewed: edit.needsReview.length },
        'Interview template edited',
      );
      return toTemplate(row);
    },

    /** Replaces one question of a DRAFT with a new AI-written one (F08-S6). */
    async regenerateQuestion(
      scope: TenantScope,
      id: string,
      questionId: string,
      { instruction }: RegenerateQuestionRequest,
    ): Promise<Template> {
      const { template, job } = await loadEditable(scope, id);
      const section = template.sections.find((s) => s.questions.some((q) => q.id === questionId));
      const current = section?.questions.find((q) => q.id === questionId);
      if (!section || !current) throw new NotFoundError('Question not found');

      const settings = job.settings ?? DEFAULT_INTERVIEW_SETTINGS;
      const skill = job.skills.find((s) => s.id === section.skillId);
      const others = template.sections
        .flatMap((s) => s.questions)
        .filter((q) => q.id !== questionId)
        .map((q) => q.text);
      const input: QuestionRegenerateInput = {
        jobTitle: job.title,
        seniority: job.seniority,
        language: settings.language as QuestionRegenerateInput['language'],
        allowFollowUps: settings.allowFollowUps,
        section: {
          title: section.title,
          skill: section.skillName
            ? { name: section.skillName, category: skill?.category ?? 'TECHNICAL' }
            : null,
        },
        current: { text: current.text, intent: current.intent, difficulty: current.difficulty },
        otherQuestions: others.slice(0, 150),
        ...(instruction ? { instruction } : {}),
      };
      const { data } = await llm.generateStructured<
        QuestionRegenerateInput,
        QuestionRegenerateOutput
      >(scope, PROMPT_IDS.questionRegenerate, input, {
        check: (q) => {
          const problems: string[] = [];
          if (sameText(q.text, current.text)) {
            problems.push('text: repeats the current question; write a different one.');
          }
          if (others.some((other) => sameText(q.text, other))) {
            problems.push('text: repeats another question in the plan.');
          }
          if (!settings.allowFollowUps && q.followUpHints.length) {
            problems.push('Follow-ups are disabled for this job; leave followUpHints empty.');
          }
          return problems;
        },
      });

      const question: Omit<StoredQuestion, 'id' | 'order'> = {
        ...data,
        isAiGenerated: true,
        editedByUser: false,
        complianceFlags: [],
      };
      await reviewQuestions(scope.orgId, job.title, [question]);
      const row = await repository.replaceDraftQuestion(scope, id, questionId, question);
      if (!row) throw changedMeanwhile();
      logger.info({ templateId: id, questionId }, 'Interview question regenerated');
      return toTemplate(row);
    },

    /**
     * Approves a DRAFT (F08-S7); the job's previous approved version becomes SUPERSEDED. The plan
     * must fit the job's current interview settings, and flagged questions need an explicit
     * acknowledgement from the recruiter.
     */
    async approve(
      scope: TenantScope,
      id: string,
      userId: string | null,
      { acknowledgeComplianceFlags }: ApproveTemplateRequest,
    ): Promise<Template> {
      const { template, job } = await loadEditable(scope, id);
      const settings = job.settings ?? DEFAULT_INTERVIEW_SETTINGS;
      const problems = approvalProblems(template, settings, job.skills);
      if (problems.length) {
        throw new ConflictError('This plan cannot be approved yet.', { problems });
      }
      const flaggedQuestions = flaggedQuestionCount(template);
      if (flaggedQuestions > 0 && !acknowledgeComplianceFlags) {
        throw new ConflictError(
          `${flaggedQuestions} question(s) have compliance flags. Review them, then confirm to approve anyway.`,
          { flaggedQuestions },
        );
      }
      const row = await repository.approve(scope, {
        id,
        jobId: template.jobId,
        approvedById: userId,
        at: now(),
      });
      if (!row) throw changedMeanwhile();
      logger.info(
        { jobId: template.jobId, templateId: id, version: template.version, flaggedQuestions },
        'Interview template approved',
      );
      return toTemplate(row);
    },

    /**
     * Starts a new DRAFT version from any finished version (F08-S7). This is how an approved plan
     * is changed: it stays locked and in use until the new draft is approved.
     */
    async createDraftFrom(
      scope: TenantScope,
      id: string,
      userId: string | null,
    ): Promise<Template> {
      const source = await loadTemplate(scope, id);
      if (source.status === 'GENERATING' || source.status === 'FAILED') {
        throw new ConflictError('Only a generated plan can be copied into a new draft.');
      }
      const job = await loadJob(scope, source.jobId);
      if (job.status === 'ARCHIVED') {
        throw new ConflictError('Archived jobs are read-only. Unarchive the job to edit it.');
      }
      const row = await repository.createDraftCopy(scope, {
        jobId: source.jobId,
        createdById: userId,
        sections: source.sections.map(({ id: _s, templateId: _t, questions, ...section }) => ({
          ...section,
          questions: questions.map(({ id: _q, sectionId: _sid, complianceFlags, ...q }) => ({
            ...q,
            complianceFlags: storedFlags(complianceFlags),
          })),
        })),
        rubric: source.rubric.map(({ id: _c, templateId: _t, ...c }) => c),
      });
      logger.info(
        { jobId: source.jobId, templateId: row.id, fromTemplateId: id },
        'Interview template draft created from a previous version',
      );
      return toTemplate(row);
    },
  };
}

export type TemplatesService = ReturnType<typeof createTemplatesService>;
