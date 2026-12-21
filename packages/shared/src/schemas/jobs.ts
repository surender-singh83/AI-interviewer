import { z } from 'zod';

import { paginationQuerySchema } from './auth';

// F05 — jobs, skills and interview settings.

export const JOB_STATUSES = ['DRAFT', 'OPEN', 'CLOSED', 'ARCHIVED'] as const;
export const jobStatusSchema = z.enum(JOB_STATUSES);
export type JobStatus = z.infer<typeof jobStatusSchema>;

/**
 * Allowed lifecycle transitions. DRAFT → OPEN → CLOSED → ARCHIVED, with reopen (CLOSED → OPEN),
 * discarding a draft (DRAFT → ARCHIVED) and unarchiving (ARCHIVED → CLOSED). Shared so the UI
 * only offers actions the API accepts.
 */
export const JOB_STATUS_TRANSITIONS: Record<JobStatus, readonly JobStatus[]> = {
  DRAFT: ['OPEN', 'ARCHIVED'],
  OPEN: ['CLOSED'],
  CLOSED: ['OPEN', 'ARCHIVED'],
  ARCHIVED: ['CLOSED'],
};

export function canTransitionJob(from: JobStatus, to: JobStatus): boolean {
  return JOB_STATUS_TRANSITIONS[from].includes(to);
}

export const SENIORITIES = ['JUNIOR', 'MID', 'SENIOR', 'LEAD'] as const;
export const senioritySchema = z.enum(SENIORITIES);
export type Seniority = z.infer<typeof senioritySchema>;

export const EMPLOYMENT_TYPES = ['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERNSHIP'] as const;
export const employmentTypeSchema = z.enum(EMPLOYMENT_TYPES);
export type EmploymentType = z.infer<typeof employmentTypeSchema>;

export const SKILL_CATEGORIES = ['TECHNICAL', 'BEHAVIORAL', 'DOMAIN'] as const;
export const skillCategorySchema = z.enum(SKILL_CATEGORIES);
export type SkillCategory = z.infer<typeof skillCategorySchema>;

export const INTERVIEW_DIFFICULTIES = ['EASY', 'MEDIUM', 'HARD'] as const;
export const interviewDifficultySchema = z.enum(INTERVIEW_DIFFICULTIES);
export type InterviewDifficulty = z.infer<typeof interviewDifficultySchema>;

/** Interview languages offered in the MVP (ISO 639-1). */
export const INTERVIEW_LANGUAGES = ['en', 'es', 'fr', 'de', 'hi'] as const;
export const interviewLanguageSchema = z.enum(INTERVIEW_LANGUAGES);

export const JOB_DESCRIPTION_MAX_LENGTH = 20_000;
export const JOB_MAX_SKILLS = 30;

/** Optional short text: blank input is stored as null. */
const optionalLabel = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use at most ${max} characters`)
    .nullish()
    .transform((v) => v || null);

export const jobBasicsSchema = z.object({
  title: z.string().trim().min(2, 'Enter a job title').max(120, 'Use at most 120 characters'),
  department: optionalLabel(80),
  location: optionalLabel(80),
  employmentType: employmentTypeSchema,
  seniority: senioritySchema,
});

export const jobDescriptionSchema = z
  .string()
  .trim()
  .max(JOB_DESCRIPTION_MAX_LENGTH, `Use at most ${JOB_DESCRIPTION_MAX_LENGTH} characters`);

export const jobSkillInputSchema = z.object({
  name: z.string().trim().min(1, 'Enter a skill').max(60, 'Use at most 60 characters'),
  category: skillCategorySchema,
  weight: z.coerce.number().int().min(1, 'Weight is 1–5').max(5, 'Weight is 1–5'),
  mustHave: z.boolean().default(false),
});
export type JobSkillInput = z.infer<typeof jobSkillInputSchema>;

/** A job's whole skills list (replaced atomically). Names must be unique, ignoring case. */
export const jobSkillsSchema = z
  .array(jobSkillInputSchema)
  .max(JOB_MAX_SKILLS, `Add at most ${JOB_MAX_SKILLS} skills`)
  .superRefine((skills, ctx) => {
    const seen = new Map<string, number>();
    skills.forEach((skill, index) => {
      const key = skill.name.trim().toLowerCase();
      if (seen.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'name'],
          message: 'This skill is already in the list',
        });
      } else seen.set(key, index);
    });
  });

export const jobInterviewSettingsSchema = z.object({
  durationMinutes: z.coerce
    .number()
    .int()
    .min(10, 'At least 10 minutes')
    .max(120, 'At most 120 minutes'),
  maxQuestions: z.coerce
    .number()
    .int()
    .min(3, 'At least 3 questions')
    .max(30, 'At most 30 questions'),
  language: interviewLanguageSchema,
  difficulty: interviewDifficultySchema,
  allowFollowUps: z.boolean(),
});
export type JobInterviewSettings = z.infer<typeof jobInterviewSettingsSchema>;

export const DEFAULT_INTERVIEW_SETTINGS: JobInterviewSettings = {
  durationMinutes: 30,
  maxQuestions: 8,
  language: 'en',
  difficulty: 'MEDIUM',
  allowFollowUps: true,
};

export const createJobRequestSchema = jobBasicsSchema.extend({
  descriptionText: jobDescriptionSchema.default(''),
  skills: jobSkillsSchema.default([]),
  settings: jobInterviewSettingsSchema.partial().default({}),
});
export type CreateJobRequest = z.input<typeof createJobRequestSchema>;

export const updateJobRequestSchema = jobBasicsSchema
  .partial()
  .extend({
    descriptionText: jobDescriptionSchema.optional(),
    settings: jobInterviewSettingsSchema.partial().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    error: 'Provide at least one field to update',
  });
export type UpdateJobRequest = z.input<typeof updateJobRequestSchema>;

export const replaceJobSkillsRequestSchema = z.object({ skills: jobSkillsSchema });
export type ReplaceJobSkillsRequest = z.input<typeof replaceJobSkillsRequestSchema>;

export const changeJobStatusRequestSchema = z.object({ status: jobStatusSchema });
export type ChangeJobStatusRequest = z.infer<typeof changeJobStatusRequestSchema>;

export const listJobsQuerySchema = paginationQuerySchema.extend({
  status: jobStatusSchema.optional(),
  search: z
    .string()
    .trim()
    .max(100)
    .optional()
    .transform((v) => v || undefined),
});
/** What clients send (after defaults): page and pageSize are numbers. */
export type ListJobsQuery = z.infer<typeof listJobsQuerySchema>;

// --- Responses ---

export const jobSkillSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  category: skillCategorySchema,
  weight: z.number().int(),
  mustHave: z.boolean(),
});
export type JobSkill = z.infer<typeof jobSkillSchema>;

export const fileAssetSummarySchema = z.object({
  id: z.uuid(),
  originalName: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int(),
  createdAt: z.iso.datetime(),
});
export type FileAssetSummary = z.infer<typeof fileAssetSummarySchema>;

export const jobListItemSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  department: z.string().nullable(),
  location: z.string().nullable(),
  employmentType: employmentTypeSchema,
  seniority: senioritySchema,
  status: jobStatusSchema,
  skillCount: z.number().int(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type JobListItem = z.infer<typeof jobListItemSchema>;

export const jobSchema = jobListItemSchema.omit({ skillCount: true }).extend({
  descriptionText: z.string(),
  skills: z.array(jobSkillSchema),
  settings: jobInterviewSettingsSchema,
  jdFile: fileAssetSummarySchema.nullable(),
  createdBy: z.object({ id: z.uuid(), name: z.string() }).nullable(),
});
export type Job = z.infer<typeof jobSchema>;

/** Why a job cannot be opened yet (empty when it can). Same rule in API and UI. */
export function jobOpenBlockers(job: { descriptionText: string; skills: unknown[] }): string[] {
  const blockers: string[] = [];
  if (!job.descriptionText.trim()) blockers.push('Add a job description');
  if (job.skills.length === 0) blockers.push('Add at least one skill');
  return blockers;
}

/** JD upload limits (F05 §5.4). */
export const JD_UPLOAD_MAX_BYTES = 5 * 1024 * 1024;
export const JD_UPLOAD_MIME_TYPES = {
  'application/pdf': 'PDF',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'DOCX',
} as const;

/** AI skill suggestions for a job (F07-S11). Suggestions only: nothing is saved until the recruiter saves the skills. */
export const suggestedSkillSchema = z.object({
  name: z.string(),
  category: skillCategorySchema,
  weight: z.number().int().min(1).max(5),
  mustHave: z.boolean(),
  reason: z.string(),
});
export type SuggestedSkill = z.infer<typeof suggestedSkillSchema>;

export const suggestSkillsResponseSchema = z.object({ skills: z.array(suggestedSkillSchema) });
export type SuggestSkillsResponse = z.infer<typeof suggestSkillsResponseSchema>;
