import { z } from 'zod';

// F07 — AI usage reporting for org admins.

export const llmUsageQuerySchema = z.object({
  /** Calendar month (UTC) as YYYY-MM; defaults to the current month. */
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use the format YYYY-MM')
    .optional(),
});
export type LlmUsageQuery = z.infer<typeof llmUsageQuerySchema>;

export const llmUsageRowSchema = z.object({
  feature: z.string(),
  model: z.string(),
  status: z.enum(['OK', 'ERROR']),
  calls: z.number().int(),
  inputTokens: z.number().int(),
  outputTokens: z.number().int(),
  cacheReadTokens: z.number().int(),
  cacheWriteTokens: z.number().int(),
  totalLatencyMs: z.number().int(),
});
export type LlmUsageRow = z.infer<typeof llmUsageRowSchema>;

export const llmUsageResponseSchema = z.object({
  month: z.string(),
  /** Budget counts input + output tokens. `limit` is null when unlimited. */
  budget: z.object({
    limit: z.number().int().nullable(),
    used: z.number().int(),
    /** True once usage passes the warning threshold (or the limit). */
    warning: z.boolean(),
    exceeded: z.boolean(),
  }),
  rows: z.array(llmUsageRowSchema),
});
export type LlmUsageResponse = z.infer<typeof llmUsageResponseSchema>;
