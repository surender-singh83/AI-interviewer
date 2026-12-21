import { z } from 'zod';

import { paginationQuerySchema } from './auth';
import { applicationStatusSchema } from './candidates';
import {
  EVALUATION_DISCLAIMER,
  evaluationSchema,
  evaluationStatusSchema,
  recommendationSchema,
  skillScoreValueSchema,
} from './evaluations';
import { senioritySchema } from './jobs';
import {
  sessionEndReasonSchema,
  sessionEventTypeSchema,
  sessionMessageRoleSchema,
  sessionStatusSchema,
} from './sessions';

// F11 — recruiter dashboard, job results, candidate reports, hiring decisions and review notes.
// AI scores are decision support only: every payload that carries scores also carries the
// disclaimer, and the decision a person records is the decision.

// --- Decisions & notes ---

export const HIRING_DECISIONS = ['ADVANCE', 'REJECT', 'HOLD'] as const;
export const hiringDecisionSchema = z.enum(HIRING_DECISIONS);
export type HiringDecision = z.infer<typeof hiringDecisionSchema>;

/** Application statuses in which a hiring decision can be recorded (the interview is over). */
export const DECIDABLE_APPLICATION_STATUSES = ['COMPLETED', 'EVALUATED', 'ADVANCED'] as const;

export const DECISION_NOTE_MAX = 2_000;
export const REVIEW_NOTE_MAX = 5_000;

export const recordDecisionRequestSchema = z.strictObject({
  decision: hiringDecisionSchema,
  /** Optional; blank is stored as null. */
  note: z
    .string()
    .trim()
    .max(DECISION_NOTE_MAX, { error: `Use at most ${DECISION_NOTE_MAX} characters` })
    .optional()
    .transform((v) => (v ? v : null)),
});
export type RecordDecisionRequest = z.input<typeof recordDecisionRequestSchema>;

export const applicationDecisionSchema = z.object({
  id: z.uuid(),
  decision: hiringDecisionSchema,
  note: z.string().nullable(),
  decidedBy: z.object({ id: z.uuid(), name: z.string() }),
  createdAt: z.iso.datetime(),
});
export type ApplicationDecision = z.infer<typeof applicationDecisionSchema>;

export const recordDecisionResponseSchema = z.object({
  decision: applicationDecisionSchema,
  applicationStatus: applicationStatusSchema,
});
export type RecordDecisionResponse = z.infer<typeof recordDecisionResponseSchema>;

export const createReviewNoteRequestSchema = z.strictObject({
  body: z
    .string()
    .trim()
    .min(1, { error: 'Write a note' })
    .max(REVIEW_NOTE_MAX, { error: `Use at most ${REVIEW_NOTE_MAX} characters` }),
});
export type CreateReviewNoteRequest = z.infer<typeof createReviewNoteRequestSchema>;

export const reviewNoteSchema = z.object({
  id: z.uuid(),
  body: z.string(),
  author: z.object({ id: z.uuid(), name: z.string() }),
  createdAt: z.iso.datetime(),
});
export type ReviewNote = z.infer<typeof reviewNoteSchema>;

/** Oldest first, so notes read as a conversation. */
export const reviewNoteListSchema = z.object({ data: z.array(reviewNoteSchema) });

// --- Dashboard ---

export const ACTIVITY_TYPES = [
  'INTERVIEW_COMPLETED',
  'INTERVIEW_ABANDONED',
  'EVALUATION_COMPLETED',
  'DECISION_RECORDED',
] as const;
export const activityTypeSchema = z.enum(ACTIVITY_TYPES);
export type ActivityType = z.infer<typeof activityTypeSchema>;

export const activityItemSchema = z.object({
  type: activityTypeSchema,
  at: z.iso.datetime(),
  applicationId: z.uuid(),
  candidateName: z.string(),
  jobId: z.uuid(),
  jobTitle: z.string(),
  /** Set for DECISION_RECORDED. */
  decision: hiringDecisionSchema.nullable(),
  /** Set for EVALUATION_COMPLETED. */
  recommendation: recommendationSchema.nullable(),
  /** Who recorded a decision. */
  actorName: z.string().nullable(),
});
export type ActivityItem = z.infer<typeof activityItemSchema>;

export const jobAttentionSchema = z.object({
  jobId: z.uuid(),
  title: z.string(),
  /** Interviewed (COMPLETED/EVALUATED) and no decision recorded yet. */
  awaitingReview: z.number().int(),
  inProgress: z.number().int(),
  totalCandidates: z.number().int(),
  templateApproved: z.boolean(),
});
export type JobAttention = z.infer<typeof jobAttentionSchema>;

export const dashboardSummarySchema = z.object({
  kpis: z.object({
    openJobs: z.number().int(),
    invitesSent: z.number().int(),
    interviewsInProgress: z.number().int(),
    interviewsCompleted: z.number().int(),
    awaitingReview: z.number().int(),
  }),
  /** Applications per status, every status present (0 when none). */
  pipeline: z.record(applicationStatusSchema, z.number().int()),
  /** Mean of the current completed evaluations' overall scores; null when there are none. */
  averageOverallScore: z.number().nullable(),
  evaluatedCount: z.number().int(),
  recentActivity: z.array(activityItemSchema),
  jobsNeedingAttention: z.array(jobAttentionSchema),
  disclaimer: z.literal(EVALUATION_DISCLAIMER),
});
export type DashboardSummary = z.infer<typeof dashboardSummarySchema>;

export const reviewQueueItemSchema = z.object({
  applicationId: z.uuid(),
  candidate: z.object({ id: z.uuid(), firstName: z.string(), lastName: z.string() }),
  job: z.object({ id: z.uuid(), title: z.string() }),
  status: applicationStatusSchema,
  interviewEndedAt: z.iso.datetime().nullable(),
  overallScore: z.number().nullable(),
  recommendation: recommendationSchema.nullable(),
  evaluationStatus: evaluationStatusSchema.nullable(),
});
export type ReviewQueueItem = z.infer<typeof reviewQueueItemSchema>;

export const reviewQueueQuerySchema = paginationQuerySchema;
export type ReviewQueueQuery = z.infer<typeof reviewQueueQuerySchema>;

// --- Job results ---

export const RESULTS_SORTS = ['overall', 'name', 'completed', 'skill'] as const;
export const resultsSortSchema = z.enum(RESULTS_SORTS);
export type ResultsSort = z.infer<typeof resultsSortSchema>;

export const jobResultsQuerySchema = paginationQuerySchema
  .extend({
    sort: resultsSortSchema.default('overall'),
    order: z.enum(['asc', 'desc']).default('desc'),
    /** Required with sort=skill: a skill of the job. */
    skillId: z.uuid().optional(),
    status: applicationStatusSchema.optional(),
    recommendation: recommendationSchema.optional(),
  })
  .refine((q) => q.sort !== 'skill' || q.skillId !== undefined, {
    error: 'Choose a skill to sort by',
    path: ['skillId'],
  });
/** Query a client sends: every field optional (the API applies the defaults). */
export type JobResultsQuery = Partial<z.output<typeof jobResultsQuerySchema>>;

export const resultSkillColumnSchema = z.object({
  skillId: z.uuid(),
  name: z.string(),
  weight: z.number().int(),
  mustHave: z.boolean(),
});
export type ResultSkillColumn = z.infer<typeof resultSkillColumnSchema>;

export const resultSkillCellSchema = z.object({
  skillId: z.uuid(),
  skillScoreId: z.uuid(),
  score: skillScoreValueSchema.nullable(),
  aiScore: skillScoreValueSchema.nullable(),
  insufficientData: z.boolean(),
  overridden: z.boolean(),
});
export type ResultSkillCell = z.infer<typeof resultSkillCellSchema>;

export const jobResultRowSchema = z.object({
  applicationId: z.uuid(),
  candidate: z.object({ id: z.uuid(), firstName: z.string(), lastName: z.string() }),
  status: applicationStatusSchema,
  interviewStatus: sessionStatusSchema,
  interviewEndedAt: z.iso.datetime().nullable(),
  evaluation: z
    .object({
      id: z.uuid(),
      status: evaluationStatusSchema,
      overallScore: z.number().nullable(),
      aiOverallScore: z.number().nullable(),
      recommendation: recommendationSchema.nullable(),
      insufficientData: z.boolean(),
      overridden: z.boolean(),
    })
    .nullable(),
  /** One cell per skill column that the evaluation scored. */
  scores: z.array(resultSkillCellSchema),
  latestDecision: hiringDecisionSchema.nullable(),
});
export type JobResultRow = z.infer<typeof jobResultRowSchema>;

export const jobResultsSchema = z.object({
  skills: z.array(resultSkillColumnSchema),
  data: z.array(jobResultRowSchema),
  meta: z.object({ page: z.number().int(), pageSize: z.number().int(), total: z.number().int() }),
  disclaimer: z.literal(EVALUATION_DISCLAIMER),
});
export type JobResults = z.infer<typeof jobResultsSchema>;

// --- Candidate report ---

export const reportMessageSchema = z.object({
  id: z.uuid(),
  seq: z.number().int(),
  role: sessionMessageRoleSchema,
  content: z.string(),
  isFollowUp: z.boolean(),
  createdAt: z.iso.datetime(),
});
export type ReportMessage = z.infer<typeof reportMessageSchema>;

export const reportEventSchema = z.object({
  id: z.uuid(),
  type: sessionEventTypeSchema,
  payload: z.record(z.string(), z.unknown()),
  createdAt: z.iso.datetime(),
});
export type ReportEvent = z.infer<typeof reportEventSchema>;

export const candidateReportSchema = z.object({
  application: z.object({
    id: z.uuid(),
    status: applicationStatusSchema,
    createdAt: z.iso.datetime(),
  }),
  candidate: z.object({
    id: z.uuid(),
    firstName: z.string(),
    lastName: z.string(),
    email: z.email(),
  }),
  job: z.object({
    id: z.uuid(),
    title: z.string(),
    department: z.string().nullable(),
    seniority: senioritySchema,
  }),
  /** The interview the evaluation is based on (else the latest one); null before any interview. */
  interview: z
    .object({
      sessionId: z.uuid(),
      status: sessionStatusSchema,
      startedAt: z.iso.datetime().nullable(),
      endedAt: z.iso.datetime().nullable(),
      endReason: sessionEndReasonSchema.nullable(),
      durationMinutes: z.number().int(),
      elapsedSeconds: z.number().int(),
    })
    .nullable(),
  evaluation: evaluationSchema.nullable(),
  transcript: z.array(reportMessageSchema),
  events: z.array(reportEventSchema),
  eventSummary: z.object({
    tabSwitches: z.number().int(),
    pastes: z.number().int(),
    reconnects: z.number().int(),
  }),
  /** Newest first. */
  decisions: z.array(applicationDecisionSchema),
  /** Oldest first. */
  notes: z.array(reviewNoteSchema),
  disclaimer: z.literal(EVALUATION_DISCLAIMER),
  generatedAt: z.iso.datetime(),
});
export type CandidateReport = z.infer<typeof candidateReportSchema>;
