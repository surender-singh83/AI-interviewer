import { z } from 'zod';

// Reference module (F02-S10): demonstrates request validation and the full API layering.

export const pingResponseSchema = z.object({
  message: z.literal('pong'),
  serverTime: z.iso.datetime(),
  databaseTime: z.iso.datetime(),
});

export type PingResponse = z.infer<typeof pingResponseSchema>;

export const pingEchoRequestSchema = z.object({
  message: z.string().trim().min(1).max(200),
});

export type PingEchoRequest = z.infer<typeof pingEchoRequestSchema>;

export const pingEchoResponseSchema = z.object({
  echo: z.string(),
  length: z.number().int().nonnegative(),
});

export type PingEchoResponse = z.infer<typeof pingEchoResponseSchema>;
