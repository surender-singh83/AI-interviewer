import { z } from 'zod';

// F10 — answer evaluation & scoring. AI scores are decision support only: every evaluation is
// shown with EVALUATION_DISCLAIMER, and people make every decision.

export const EVALUATION_DISCLAIMER = 'AI-assisted — requires human review';

export const EVALUATION_STATUSES = ['PENDING', 'RUNNING', 'COMPLETED', 'FAILED'] as const;
export const evaluationStatusSchema = z.enum(EVALUATION_STATUSES);
export type EvaluationStatus = z.infer<typeof evaluationStatusSchema>;

export const RECOMMENDATIONS = ['STRONG_YES', 'YES', 'MAYBE', 'NO'] as const;
export const recommendationSchema = z.enum(RECOMMENDATIONS);
export type Recommendation = z.infer<typeof recommendationSchema>;

export const SCORE_CONFIDENCES = ['LOW', 'MEDIUM', 'HIGH'] as const;
export const scoreConfidenceSchema = z.enum(SCORE_CONFIDENCES);
export type ScoreConfidence = z.infer<typeof scoreConfidenceSchema>;

/** Why an evaluation FAILED (provider-neutral). */
export const EVALUATION_ERROR_CODES = [
  'AI_UNAVAILABLE',
  'AI_REFUSED',
  'AI_UNUSABLE_ANSWER',
  'AI_BUDGET_EXCEEDED',
  'NO_RUBRIC',
  'SESSION_NOT_FINISHED',
  'INTERNAL',
] as const;
export const evaluationErrorCodeSchema = z.enum(EVALUATION_ERROR_CODES);
export type EvaluationErrorCode = z.infer<typeof evaluationErrorCodeSchema>;

export const skillScoreValueSchema = z.number().int().min(1).max(5);

export const evaluationEvidenceSchema = z.object({
  messageId: z.uuid(),
  /** Position of the message in the transcript. */
  seq: z.number().int().min(1),
  quote: z.string(),
});
export type EvaluationEvidence = z.infer<typeof evaluationEvidenceSchema>;

export const scoreOverrideSchema = z.object({
  id: z.uuid(),
  userId: z.uuid(),
  userName: z.string(),
  oldScore: skillScoreValueSchema.nullable(),
  newScore: skillScoreValueSchema,
  reason: z.string(),
  createdAt: z.iso.datetime(),
});
export type ScoreOverride = z.infer<typeof scoreOverrideSchema>;

export const skillScoreSchema = z.object({
  id: z.uuid(),
  rubricCriterionId: z.uuid().nullable(),
  skillId: z.uuid().nullable(),
  skillName: z.string(),
  weight: z.number().int().min(1).max(5),
  mustHave: z.boolean(),
  /** Current score (after any override); null = insufficient data, never a 1. */
  score: skillScoreValueSchema.nullable(),
  /** The AI's own score, kept when a person overrides it. */
  aiScore: skillScoreValueSchema.nullable(),
  insufficientData: z.boolean(),
  confidence: scoreConfidenceSchema.nullable(),
  rationale: z.string(),
  /** Quotes verified against the transcript. */
  evidence: z.array(evaluationEvidenceSchema),
  /** Quotes the AI gave that were not in the transcript (dropped). */
  rejectedEvidence: z.number().int().min(0),
  /** Oldest first. */
  overrides: z.array(scoreOverrideSchema),
});
export type SkillScore = z.infer<typeof skillScoreSchema>;

export const evaluationSchema = z.object({
  id: z.uuid(),
  applicationId: z.uuid(),
  sessionId: z.uuid(),
  status: evaluationStatusSchema,
  errorCode: evaluationErrorCodeSchema.nullable(),
  /** Weighted mean 1.00 … 5.00 computed in code; reflects overrides. */
  overallScore: z.number().nullable(),
  aiOverallScore: z.number().nullable(),
  recommendation: recommendationSchema.nullable(),
  aiRecommendation: recommendationSchema.nullable(),
  insufficientData: z.boolean(),
  summary: z.string().nullable(),
  strengths: z.array(z.string()),
  concerns: z.array(z.string()),
  disclaimer: z.literal(EVALUATION_DISCLAIMER),
  modelVersion: z.string().nullable(),
  promptVersion: z.string().nullable(),
  /** Set for a re-run a person asked for. */
  requestedById: z.uuid().nullable(),
  startedAt: z.iso.datetime().nullable(),
  completedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  skillScores: z.array(skillScoreSchema),
});
export type Evaluation = z.infer<typeof evaluationSchema>;

export const OVERRIDE_REASON_MIN = 10;
export const OVERRIDE_REASON_MAX = 1_000;

export const overrideSkillScoreRequestSchema = z.strictObject({
  score: skillScoreValueSchema,
  reason: z
    .string()
    .trim()
    .min(OVERRIDE_REASON_MIN, {
      error: `Explain the change in at least ${OVERRIDE_REASON_MIN} characters`,
    })
    .max(OVERRIDE_REASON_MAX),
});
export type OverrideSkillScoreRequest = z.infer<typeof overrideSkillScoreRequestSchema>;
