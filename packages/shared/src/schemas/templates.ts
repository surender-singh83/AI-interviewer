import { z } from 'zod';

import { interviewDifficultySchema } from './jobs';

// F08 — interview templates (AI-generated question plan + rubric per job).

export const TEMPLATE_STATUSES = [
  'GENERATING',
  'FAILED',
  'DRAFT',
  'APPROVED',
  'SUPERSEDED',
] as const;
export const templateStatusSchema = z.enum(TEMPLATE_STATUSES);
export type TemplateStatus = z.infer<typeof templateStatusSchema>;

/**
 * Why a generation failed (`errorCode` when status is FAILED). Safe to show; the UI maps each to
 * a message.
 */
export const TEMPLATE_ERROR_CODES = [
  /** The AI's answer was unusable even after one repair attempt. */
  'AI_UNUSABLE_ANSWER',
  /** The AI service was unavailable or not configured. */
  'AI_UNAVAILABLE',
  /** The organisation used up its monthly AI budget. */
  'AI_BUDGET_EXCEEDED',
  /** The AI declined to produce a plan. */
  'AI_REFUSED',
  /** The job was archived, deleted or lost its skills while queued. */
  'JOB_NOT_READY',
  'INTERNAL',
] as const;
export const templateErrorCodeSchema = z.enum(TEMPLATE_ERROR_CODES);
export type TemplateErrorCode = z.infer<typeof templateErrorCodeSchema>;

/**
 * Lightweight state of one template version: returned by the generate call (202) and by the
 * status endpoint the UI polls while the plan is being generated (F08-S4).
 */
export const templateStatusResponseSchema = z.object({
  id: z.uuid(),
  jobId: z.uuid(),
  version: z.number().int().min(1),
  status: templateStatusSchema,
  errorCode: templateErrorCodeSchema.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type TemplateStatusResponse = z.infer<typeof templateStatusResponseSchema>;

/**
 * Characteristics an interview must never ask about or score on (CLAUDE.md, LLM rules). Used to
 * label compliance flags on generated questions (F08-S5).
 */
export const PROTECTED_CHARACTERISTICS = [
  'AGE',
  'GENDER',
  'SEXUAL_ORIENTATION',
  'RELIGION',
  'ETHNICITY',
  'NATIONALITY',
  'MARITAL_FAMILY_STATUS',
  'PREGNANCY',
  'HEALTH_DISABILITY',
  'POLITICAL_VIEWS',
  'OTHER',
] as const;
export const protectedCharacteristicSchema = z.enum(PROTECTED_CHARACTERISTICS);
export type ProtectedCharacteristic = z.infer<typeof protectedCharacteristicSchema>;

/** A possible compliance problem on a question: found by the rule list or by the AI review. */
export const complianceFlagSchema = z.object({
  category: protectedCharacteristicSchema,
  source: z.enum(['RULE', 'AI']),
  /** Short explanation for the recruiter (for RULE flags: the matched wording). */
  reason: z.string().min(1).max(300),
});
export type ComplianceFlag = z.infer<typeof complianceFlagSchema>;

// ── Template content (F08-S6/S7) ────────────────────────────────────────────────────────────────

/** Limits shared by the generator (interview-plan prompt), the editor and the API. */
export const TEMPLATE_MAX_SECTIONS = 12;
export const TEMPLATE_MAX_QUESTIONS_PER_SECTION = 10;
export const TEMPLATE_MAX_SIGNALS = 6;
export const TEMPLATE_MAX_FOLLOW_UP_HINTS = 4;
export const TEMPLATE_MAX_RUBRIC_CRITERIA = 30;

const templateText = (max: number) =>
  z
    .string()
    .trim()
    .min(1, { error: 'Required' })
    .max(max, { error: `At most ${max} characters` });

export const templateQuestionSchema = z.object({
  id: z.uuid(),
  order: z.number().int().min(0),
  text: z.string(),
  /** What the question is meant to find out. */
  intent: z.string(),
  difficulty: interviewDifficultySchema,
  expectedSignals: z.array(z.string()),
  followUpHints: z.array(z.string()),
  /** False for questions the recruiter added by hand. */
  isAiGenerated: z.boolean(),
  /** True once the recruiter changed (or wrote) the question. */
  editedByUser: z.boolean(),
  complianceFlags: z.array(complianceFlagSchema),
});
export type TemplateQuestion = z.infer<typeof templateQuestionSchema>;

export const templateSectionSchema = z.object({
  id: z.uuid(),
  order: z.number().int().min(0),
  /** Current job skill this section assesses (null once the skill was edited away). */
  skillId: z.uuid().nullable(),
  /** Skill name snapshot; null for a general section such as a warm-up. */
  skillName: z.string().nullable(),
  title: z.string(),
  timeBudgetMinutes: z.number().int(),
  questions: z.array(templateQuestionSchema),
});
export type TemplateSection = z.infer<typeof templateSectionSchema>;

export const rubricCriterionSchema = z.object({
  id: z.uuid(),
  skillId: z.uuid().nullable(),
  skillName: z.string(),
  description: z.string(),
  level1: z.string(),
  level3: z.string(),
  level5: z.string(),
  /** 1 … 5; drives score aggregation (F10). */
  weight: z.number().int().min(1).max(5),
});
export type RubricCriterion = z.infer<typeof rubricCriterionSchema>;

/** One version in a job's template list. */
export const templateListItemSchema = templateStatusResponseSchema.extend({
  approvedAt: z.iso.datetime().nullable(),
  sectionCount: z.number().int().min(0),
  questionCount: z.number().int().min(0),
});
export type TemplateListItem = z.infer<typeof templateListItemSchema>;

export const templateListResponseSchema = z.object({ data: z.array(templateListItemSchema) });
export type TemplateListResponse = z.infer<typeof templateListResponseSchema>;

/** A full template version: sections with questions, and the rubric. */
export const templateSchema = templateStatusResponseSchema.extend({
  approvedAt: z.iso.datetime().nullable(),
  approvedById: z.uuid().nullable(),
  sections: z.array(templateSectionSchema),
  rubric: z.array(rubricCriterionSchema),
});
export type Template = z.infer<typeof templateSchema>;

/** Rejects the same id twice in one list (a question or section cannot appear twice). */
function uniqueIds(
  items: { id?: string | undefined }[],
  ctx: z.RefinementCtx,
  path: PropertyKey[],
) {
  const seen = new Set<string>();
  items.forEach((item, index) => {
    if (!item.id) return;
    if (seen.has(item.id)) {
      ctx.addIssue({ code: 'custom', path: [...path, index, 'id'], message: 'Listed twice' });
    }
    seen.add(item.id);
  });
}

/** A question in an edit request: `id` keeps an existing question, no `id` adds a new one. */
export const templateQuestionInputSchema = z.object({
  id: z.uuid().optional(),
  text: templateText(600),
  intent: templateText(300),
  difficulty: interviewDifficultySchema,
  expectedSignals: z.array(templateText(200)).min(1).max(TEMPLATE_MAX_SIGNALS),
  followUpHints: z.array(templateText(200)).max(TEMPLATE_MAX_FOLLOW_UP_HINTS),
});
export type TemplateQuestionInput = z.infer<typeof templateQuestionInputSchema>;

export const templateSectionInputSchema = z.object({
  id: z.uuid().optional(),
  /**
   * Omitted: keep the section's current skill (a new section becomes a general one). null: make
   * it a general section. A uuid: one of the job's current skills.
   */
  skillId: z.uuid().nullable().optional(),
  title: templateText(120),
  timeBudgetMinutes: z
    .number({ error: 'Enter the minutes' })
    .int({ error: 'Whole minutes only' })
    .min(1, { error: 'At least 1 minute' })
    .max(120, { error: 'At most 120 minutes' }),
  questions: z.array(templateQuestionInputSchema).min(1).max(TEMPLATE_MAX_QUESTIONS_PER_SECTION),
});
export type TemplateSectionInput = z.infer<typeof templateSectionInputSchema>;

/** A rubric criterion in an edit request: `id` keeps one, a new one needs the job `skillId`. */
export const rubricCriterionInputSchema = z
  .object({
    id: z.uuid().optional(),
    skillId: z.uuid().optional(),
    description: templateText(400),
    level1: templateText(400),
    level3: templateText(400),
    level5: templateText(400),
    weight: z.number().int().min(1).max(5),
  })
  .refine((c) => c.id !== undefined || c.skillId !== undefined, {
    message: 'A new criterion needs the skill it assesses',
    path: ['skillId'],
  });
export type RubricCriterionInput = z.infer<typeof rubricCriterionInputSchema>;

/**
 * Edit a DRAFT template (F08-S6). Each list given replaces that part of the template in the order
 * sent (reorder = send in the new order; remove = leave out). Omitted lists stay as they are.
 */
export const updateTemplateRequestSchema = z
  .object({
    sections: z.array(templateSectionInputSchema).min(1).max(TEMPLATE_MAX_SECTIONS).optional(),
    rubric: z.array(rubricCriterionInputSchema).max(TEMPLATE_MAX_RUBRIC_CRITERIA).optional(),
  })
  .superRefine((body, ctx) => {
    if (!body.sections && !body.rubric) {
      ctx.addIssue({ code: 'custom', path: [], message: 'Send sections, rubric or both' });
    }
    if (body.sections) {
      uniqueIds(body.sections, ctx, ['sections']);
      uniqueIds(
        body.sections.flatMap((s) => s.questions),
        ctx,
        ['questions'],
      );
    }
    if (body.rubric) uniqueIds(body.rubric, ctx, ['rubric']);
  });
export type UpdateTemplateRequest = z.infer<typeof updateTemplateRequestSchema>;

/** Regenerate one question (F08-S6), optionally steered by the recruiter. */
export const regenerateQuestionRequestSchema = z.object({
  instruction: z.string().trim().max(300).optional(),
});
export type RegenerateQuestionRequest = z.infer<typeof regenerateQuestionRequestSchema>;

/** Approve a DRAFT (F08-S7). Flagged questions need an explicit acknowledgement. */
export const approveTemplateRequestSchema = z.object({
  acknowledgeComplianceFlags: z.boolean().default(false),
});
export type ApproveTemplateRequest = z.infer<typeof approveTemplateRequestSchema>;

export const templateQuestionParamsSchema = z.object({
  id: z.uuid({ error: 'Invalid id' }),
  questionId: z.uuid({ error: 'Invalid id' }),
});
