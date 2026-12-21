import { z } from 'zod';

/**
 * Public (browser-visible) environment. Anything here ships in the JS bundle — never secrets.
 * Validated when next.config.ts loads, so `next dev` and `next build` fail fast on bad config.
 */
export const publicEnvSchema = z.object({
  NEXT_PUBLIC_API_URL: z.url({
    protocol: /^https?$/,
    error: 'must be the http(s) base URL of the API, e.g. http://localhost:4000',
  }),
});

export type PublicEnv = z.infer<typeof publicEnvSchema>;

export function parsePublicEnv(
  // Each variable is read by its literal name so Next.js can inline it into client bundles.
  source: Record<keyof PublicEnv, string | undefined> = {
    NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
  },
): PublicEnv {
  const result = publicEnvSchema.safeParse(source);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(
      `Invalid public environment configuration:\n${lines.join('\n')}\n` +
        'Copy apps/web/.env.example to apps/web/.env.local (or set the variables in CI).',
    );
  }
  return result.data;
}
