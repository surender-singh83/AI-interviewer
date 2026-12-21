import { z } from 'zod';

import { paginationQuerySchema } from './auth';
import { EVALUATION_DISCLAIMER, recommendationSchema } from './evaluations';

// F12 — audit trail, data retention and the score-distribution (bias monitoring) report.

// --- Audit log ---

export const AUDIT_ACTOR_TYPES = ['USER', 'CANDIDATE', 'SYSTEM'] as const;
export const auditActorTypeSchema = z.enum(AUDIT_ACTOR_TYPES);
export type AuditActorType = z.infer<typeof auditActorTypeSchema>;

/** Every audited action. Adding one here makes it filterable in the viewer. */
export const AUDIT_ACTIONS = [
  'CANDIDATE_VIEWED',
  'CANDIDATE_UPDATED',
  'CANDIDATE_ERASED',
  'CANDIDATE_EXPORTED',
  'CANDIDATE_PURGED',
  'RESUME_UPLOADED',
  'RESUME_DOWNLOADED',
  'APPLICATION_STATUS_CHANGED',
  'INVITE_SENT',
  'EVALUATION_VIEWED',
  'EVALUATION_RERUN',
  'SCORE_OVERRIDDEN',
  'REPORT_VIEWED',
  'REPORT_EXPORTED',
  'DECISION_RECORDED',
  'NOTE_ADDED',
  'USER_UPDATED',
  'ORG_SETTINGS_UPDATED',
  // Sign-in events (only for existing accounts: an unknown email belongs to no organisation).
  'LOGIN_SUCCEEDED',
  'LOGIN_FAILED',
  'LOGOUT',
  'PASSWORD_RESET',
] as const;
export const auditActionSchema = z.enum(AUDIT_ACTIONS);
export type AuditAction = z.infer<typeof auditActionSchema>;

export const AUDIT_RESOURCE_TYPES = [
  'CANDIDATE',
  'APPLICATION',
  'SKILL_SCORE',
  'USER',
  'ORGANIZATION',
] as const;
export const auditResourceTypeSchema = z.enum(AUDIT_RESOURCE_TYPES);
export type AuditResourceType = z.infer<typeof auditResourceTypeSchema>;

export const auditLogEntrySchema = z.object({
  id: z.uuid(),
  actorType: auditActorTypeSchema,
  actorId: z.uuid().nullable(),
  /** Resolved for staff users; null for candidates, the system or a deleted user. */
  actorName: z.string().nullable(),
  action: auditActionSchema,
  resourceType: auditResourceTypeSchema,
  resourceId: z.uuid().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  ip: z.string().nullable(),
  createdAt: z.iso.datetime(),
});
export type AuditLogEntry = z.infer<typeof auditLogEntrySchema>;

export const listAuditLogsQuerySchema = paginationQuerySchema.extend({
  actorId: z.uuid().optional(),
  action: auditActionSchema.optional(),
  resourceType: auditResourceTypeSchema.optional(),
  resourceId: z.uuid().optional(),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
});
export type ListAuditLogsQuery = Partial<z.output<typeof listAuditLogsQuerySchema>>;

// --- Data retention ---

export const RETENTION_DAYS_MIN = 30;
export const RETENTION_DAYS_MAX = 3_650;

export const orgDataSettingsSchema = z.object({
  retentionDays: z.number().int(),
});
export type OrgDataSettings = z.infer<typeof orgDataSettingsSchema>;

export const updateOrgDataSettingsRequestSchema = z.strictObject({
  retentionDays: z.coerce
    .number({ error: 'Enter a number of days' })
    .int({ error: 'Use whole days' })
    .min(RETENTION_DAYS_MIN, { error: `Keep data for at least ${RETENTION_DAYS_MIN} days` })
    .max(RETENTION_DAYS_MAX, { error: `Keep data for at most ${RETENTION_DAYS_MAX} days` }),
});
export type UpdateOrgDataSettingsRequest = z.input<typeof updateOrgDataSettingsRequestSchema>;

// --- Score distribution (bias monitoring) ---

/** Overall-score histogram buckets: [1,2), [2,3), [3,4), [4,5]. */
export const SCORE_BUCKETS = ['1-2', '2-3', '3-4', '4-5'] as const;
export type ScoreBucket = (typeof SCORE_BUCKETS)[number];

export const scoreDistributionPeriodSchema = z.object({
  /** First day of the month, YYYY-MM. */
  month: z.string().regex(/^\d{4}-\d{2}$/),
  evaluated: z.number().int(),
  /** Evaluated but too little evidence for an overall score. */
  insufficientData: z.number().int(),
  meanOverall: z.number().nullable(),
  /** Same mean with the AI's original scores (before reviewer changes). */
  meanAiOverall: z.number().nullable(),
  buckets: z.record(z.enum(SCORE_BUCKETS), z.number().int()),
  recommendations: z.record(recommendationSchema, z.number().int()),
  /** Share of evaluations with at least one reviewer change (0-1). */
  overrideRate: z.number(),
  /** Share of decided candidates whose decision went against the AI recommendation (0-1). */
  disagreementRate: z.number().nullable(),
});
export type ScoreDistributionPeriod = z.infer<typeof scoreDistributionPeriodSchema>;

export const scoreDistributionSchema = z.object({
  job: z.object({ id: z.uuid(), title: z.string() }).nullable(),
  months: z.array(scoreDistributionPeriodSchema),
  skills: z.array(
    z.object({
      name: z.string(),
      scored: z.number().int(),
      meanScore: z.number().nullable(),
      insufficientData: z.number().int(),
    }),
  ),
  /** Fewer evaluations than this in a month: the figures are shown but flagged as unreliable. */
  minSample: z.number().int(),
  disclaimer: z.literal(EVALUATION_DISCLAIMER),
});
export type ScoreDistribution = z.infer<typeof scoreDistributionSchema>;

export const scoreDistributionQuerySchema = z.object({
  jobId: z.uuid().optional(),
  months: z.coerce.number().int().min(1).max(24).default(6),
});
export type ScoreDistributionQuery = Partial<z.output<typeof scoreDistributionQuerySchema>>;
