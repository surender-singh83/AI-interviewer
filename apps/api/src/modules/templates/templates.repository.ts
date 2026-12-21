import type { TemplateErrorCode } from '@aiinterviewer/shared';

import type { Prisma } from '../../generated/prisma/client';
import { isUniqueViolation, type PrismaClient } from '../../lib/prisma';
import { scoped, type TenantScope } from '../../lib/tenant';

import type { CheckedTemplateContent } from './templates.compliance';
import type { StoredCriterion, StoredQuestion, StoredSection } from './templates.edit';

const detailInclude = {
  sections: {
    orderBy: { order: 'asc' },
    include: { questions: { orderBy: { order: 'asc' } } },
  },
  rubric: { orderBy: [{ weight: 'desc' }, { skillName: 'asc' }] },
} as const satisfies Prisma.InterviewTemplateInclude;

export type TemplateDetailRow = Prisma.InterviewTemplateGetPayload<{
  include: typeof detailInclude;
}>;

const statusSelect = {
  id: true,
  jobId: true,
  version: true,
  status: true,
  errorCode: true,
  createdAt: true,
  updatedAt: true,
} as const satisfies Prisma.InterviewTemplateSelect;

export type TemplateStatusRow = Prisma.InterviewTemplateGetPayload<{ select: typeof statusSelect }>;

/** Concurrent generations for one job can race for the next version number; retry a few times. */
const VERSION_ATTEMPTS = 3;

const listSelect = {
  ...statusSelect,
  approvedAt: true,
  sections: { select: { _count: { select: { questions: true } } } },
} as const satisfies Prisma.InterviewTemplateSelect;

export type TemplateListRow = Prisma.InterviewTemplateGetPayload<{ select: typeof listSelect }>;

type Tx = Prisma.TransactionClient;

/** Thrown inside a transaction to roll it back when a status precondition no longer holds. */
class StaleTemplate extends Error {}

/** Runs `work`; null when it threw StaleTemplate (the transaction was rolled back). */
async function unlessStale<T>(work: () => Promise<T>): Promise<T | null> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof StaleTemplate) return null;
    throw err;
  }
}

/** Touches a DRAFT (bumps updatedAt), or rolls back when it is no longer a draft. */
async function lockDraft(tx: Tx, scope: TenantScope, id: string) {
  const { count } = await tx.interviewTemplate.updateMany({
    where: scoped(scope, { id, status: 'DRAFT' as const }),
    data: { updatedAt: new Date() },
  });
  if (count === 0) throw new StaleTemplate();
}

function questionData(q: StoredQuestion) {
  return {
    ...(q.id ? { id: q.id } : {}),
    order: q.order,
    text: q.text,
    intent: q.intent,
    difficulty: q.difficulty,
    expectedSignals: q.expectedSignals,
    followUpHints: q.followUpHints,
    isAiGenerated: q.isAiGenerated,
    editedByUser: q.editedByUser,
    complianceFlags: q.complianceFlags,
  };
}

async function insertSections(tx: Tx, templateId: string, sections: StoredSection[]) {
  for (const { questions, id, ...section } of sections) {
    await tx.templateSection.create({
      data: {
        ...(id ? { id } : {}),
        ...section,
        templateId,
        questions: { create: questions.map(questionData) },
      },
    });
  }
}

async function insertRubric(tx: Tx, templateId: string, rubric: StoredCriterion[]) {
  await tx.rubricCriterion.createMany({
    data: rubric.map(({ id, ...c }) => ({ ...(id ? { id } : {}), ...c, templateId })),
  });
}

const findDetailTx = (tx: Tx, scope: TenantScope, id: string) =>
  tx.interviewTemplate
    .findFirst({ where: scoped(scope, { id }), include: detailInclude })
    .then((row) => row!);

/** Interview templates (F08). Every query is tenant-scoped. */
export function createTemplatesRepository(prisma: PrismaClient) {
  /** Runs `create` in a transaction with the job's next version number (max + 1). */
  async function withNextVersion<T>(
    scope: TenantScope,
    jobId: string,
    create: (tx: Tx, version: number) => Promise<T>,
  ): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await prisma.$transaction(async (tx) => {
          const { _max } = await tx.interviewTemplate.aggregate({
            where: scoped(scope, { jobId }),
            _max: { version: true },
          });
          return create(tx, (_max.version ?? 0) + 1);
        });
      } catch (err) {
        if (!isUniqueViolation(err) || attempt >= VERSION_ATTEMPTS) throw err;
      }
    }
  }

  return {
    /** The job with what generation needs: skills in display order and interview settings. */
    findJobForGeneration(scope: TenantScope, jobId: string) {
      return prisma.job.findFirst({
        where: scoped(scope, { id: jobId }),
        select: {
          id: true,
          status: true,
          title: true,
          seniority: true,
          descriptionText: true,
          skills: {
            orderBy: { position: 'asc' },
            select: {
              id: true,
              name: true,
              category: true,
              weight: true,
              mustHave: true,
              position: true,
            },
          },
          settings: true,
        },
      });
    },

    findDetail(scope: TenantScope, id: string): Promise<TemplateDetailRow | null> {
      return prisma.interviewTemplate.findFirst({
        where: scoped(scope, { id }),
        include: detailInclude,
      });
    },

    findStatus(scope: TenantScope, id: string): Promise<TemplateStatusRow | null> {
      return prisma.interviewTemplate.findFirst({
        where: scoped(scope, { id }),
        select: statusSelect,
      });
    },

    /** The job's generation in progress, if any. */
    findGenerating(scope: TenantScope, jobId: string): Promise<TemplateStatusRow | null> {
      return prisma.interviewTemplate.findFirst({
        where: scoped(scope, { jobId, status: 'GENERATING' as const }),
        select: statusSelect,
      });
    },

    /** Reserves the job's next version as a GENERATING row (filled in by the worker). */
    createGenerating(
      scope: TenantScope,
      input: { jobId: string; createdById: string | null },
    ): Promise<TemplateStatusRow> {
      return withNextVersion(scope, input.jobId, (tx, version) =>
        tx.interviewTemplate.create({
          data: {
            orgId: scope.orgId,
            jobId: input.jobId,
            version,
            status: 'GENERATING',
            createdById: input.createdById,
          },
          select: statusSelect,
        }),
      );
    },

    /** The job's versions, newest first, with section and question counts. */
    listForJob(scope: TenantScope, jobId: string): Promise<TemplateListRow[]> {
      return prisma.interviewTemplate.findMany({
        where: scoped(scope, { jobId }),
        orderBy: { version: 'desc' },
        select: listSelect,
      });
    },

    /** A new DRAFT version holding the given content (F08-S7: approved versions stay locked). */
    createDraftCopy(
      scope: TenantScope,
      input: {
        jobId: string;
        createdById: string | null;
        sections: StoredSection[];
        rubric: StoredCriterion[];
      },
    ): Promise<TemplateDetailRow> {
      return withNextVersion(scope, input.jobId, async (tx, version) => {
        const { id } = await tx.interviewTemplate.create({
          data: {
            orgId: scope.orgId,
            jobId: input.jobId,
            version,
            status: 'DRAFT',
            createdById: input.createdById,
          },
          select: { id: true },
        });
        await insertSections(tx, id, input.sections);
        await insertRubric(tx, id, input.rubric);
        return findDetailTx(tx, scope, id);
      });
    },

    /**
     * Replaces the sections and/or rubric of a DRAFT, keeping the ids sent. Null when the template
     * stopped being a draft meanwhile (e.g. approved by someone else).
     */
    replaceDraftContent(
      scope: TenantScope,
      id: string,
      content: { sections?: StoredSection[]; rubric?: StoredCriterion[] },
    ): Promise<TemplateDetailRow | null> {
      return unlessStale(() =>
        prisma.$transaction(async (tx) => {
          await lockDraft(tx, scope, id);
          if (content.sections) {
            await tx.templateSection.deleteMany({ where: { templateId: id } });
            await insertSections(tx, id, content.sections);
          }
          if (content.rubric) {
            await tx.rubricCriterion.deleteMany({ where: { templateId: id } });
            await insertRubric(tx, id, content.rubric);
          }
          return findDetailTx(tx, scope, id);
        }),
      );
    },

    /** Replaces one question of a DRAFT in place (regeneration). Null when no longer possible. */
    replaceDraftQuestion(
      scope: TenantScope,
      id: string,
      questionId: string,
      question: Omit<StoredQuestion, 'id' | 'order'>,
    ): Promise<TemplateDetailRow | null> {
      return unlessStale(() =>
        prisma.$transaction(async (tx) => {
          await lockDraft(tx, scope, id);
          const { count } = await tx.templateQuestion.updateMany({
            where: { id: questionId, section: { templateId: id } },
            data: {
              text: question.text,
              intent: question.intent,
              difficulty: question.difficulty,
              expectedSignals: question.expectedSignals,
              followUpHints: question.followUpHints,
              isAiGenerated: question.isAiGenerated,
              editedByUser: question.editedByUser,
              complianceFlags: question.complianceFlags,
            },
          });
          // The question was removed by a concurrent edit.
          if (count === 0) throw new StaleTemplate();
          return findDetailTx(tx, scope, id);
        }),
      );
    },

    /**
     * DRAFT → APPROVED; the job's previously approved version becomes SUPERSEDED. Approvals of one
     * job are serialised by a row lock on the job, so it never has two APPROVED versions. Null
     * when the template is no longer a draft.
     */
    approve(
      scope: TenantScope,
      input: { id: string; jobId: string; approvedById: string | null; at: Date },
    ): Promise<TemplateDetailRow | null> {
      return unlessStale(() =>
        prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "jobs" WHERE "id" = ${input.jobId}::uuid AND "orgId" = ${scope.orgId}::uuid FOR UPDATE`;
          await tx.interviewTemplate.updateMany({
            where: scoped(scope, {
              jobId: input.jobId,
              status: 'APPROVED' as const,
              id: { not: input.id },
            }),
            data: { status: 'SUPERSEDED' },
          });
          const { count } = await tx.interviewTemplate.updateMany({
            where: scoped(scope, { id: input.id, status: 'DRAFT' as const }),
            data: { status: 'APPROVED', approvedById: input.approvedById, approvedAt: input.at },
          });
          if (count === 0) throw new StaleTemplate();
          return findDetailTx(tx, scope, input.id);
        }),
      );
    },

    /**
     * Stores the generated content and moves GENERATING → DRAFT. Returns null when the template
     * is no longer GENERATING (already handled, or marked failed), so a re-run job is harmless.
     */
    async completeDraft(
      scope: TenantScope,
      id: string,
      input: { generatedByLlmCallId: string | null; content: CheckedTemplateContent },
    ): Promise<TemplateDetailRow | null> {
      return prisma.$transaction(async (tx) => {
        // Usage recording never fails a feature (F07), so the call row may be missing.
        const llmCall = input.generatedByLlmCallId
          ? await tx.llmCall.findFirst({
              where: scoped(scope, { id: input.generatedByLlmCallId }),
              select: { id: true },
            })
          : null;
        const { count } = await tx.interviewTemplate.updateMany({
          where: scoped(scope, { id, status: 'GENERATING' as const }),
          data: { status: 'DRAFT', errorCode: null, generatedByLlmCallId: llmCall?.id ?? null },
        });
        if (count === 0) return null;

        for (const { questions, ...section } of input.content.sections) {
          await tx.templateSection.create({
            data: { ...section, templateId: id, questions: { create: questions } },
          });
        }
        await tx.rubricCriterion.createMany({
          data: input.content.rubric.map((c) => ({ ...c, templateId: id })),
        });
        return tx.interviewTemplate.findFirst({
          where: scoped(scope, { id }),
          include: detailInclude,
        });
      });
    },

    /** GENERATING → FAILED. No-op (false) when the template already left GENERATING. */
    async markFailed(scope: TenantScope, id: string, errorCode: TemplateErrorCode) {
      const { count } = await prisma.interviewTemplate.updateMany({
        where: scoped(scope, { id, status: 'GENERATING' as const }),
        data: { status: 'FAILED', errorCode },
      });
      return count > 0;
    },
  };
}

export type TemplatesRepository = ReturnType<typeof createTemplatesRepository>;
