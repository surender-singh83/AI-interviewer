import { z } from 'zod';

/** Response of `GET /health/live` — the process is up. */
export const healthLiveResponseSchema = z.object({
  status: z.literal('ok'),
  uptimeSeconds: z.number().nonnegative(),
  timestamp: z.iso.datetime(),
});

export type HealthLiveResponse = z.infer<typeof healthLiveResponseSchema>;

export const dependencyStatusSchema = z.enum(['up', 'down']);

/** Response of `GET /health/ready` — 200 when every dependency is up, 503 otherwise. */
export const healthReadyResponseSchema = z.object({
  status: z.enum(['ok', 'unavailable']),
  checks: z.object({
    database: dependencyStatusSchema,
    redis: dependencyStatusSchema,
  }),
  timestamp: z.iso.datetime(),
});

export type HealthReadyResponse = z.infer<typeof healthReadyResponseSchema>;
