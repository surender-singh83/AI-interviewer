import { createHash } from 'node:crypto';

import type { RequestHandler } from 'express';
import { rateLimit, type Options } from 'express-rate-limit';

import type { AppConfig } from '../../config';
import { RateLimitError } from '../../lib/errors';
import type { Logger } from '../../lib/logger';
import { RedisRateLimitStore } from '../../lib/rate-limit-store';
import type { Redis } from '../../lib/redis';

/** Per-IP failed logins may come from many people behind one office NAT, so allow more. */
const IP_FAILED_LOGIN_MULTIPLIER = 4;

/** Rate-limit key for an email without putting the address (PII) into Redis. */
function emailKey(body: unknown): string {
  const raw = (body as { email?: unknown } | undefined)?.email;
  const email = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return createHash('sha256').update(email).digest('hex').slice(0, 32);
}

/**
 * Redis-backed limits for auth routes (F04-S9), shared across API instances:
 * - login: N failed attempts per email and 4N per IP per window (successful logins don't count);
 * - other unauthenticated auth routes: M requests per IP per window;
 * - candidate invite routes (F06): CANDIDATE_RATE_LIMIT_MAX requests per IP per window, counted
 *   separately (many candidates may share one office or campus IP).
 * If Redis is down the limiters fail open (logged) so an outage doesn't lock everyone out.
 */
export function createAuthRateLimits(
  config: Pick<AppConfig, 'auth' | 'candidates'>,
  redis: Redis,
  logger: Logger,
): { loginLimits: RequestHandler[]; authLimit: RequestHandler; publicLimit: RequestHandler } {
  const { windowMs, maxFailedLogins, max } = config.auth.rateLimit;

  const common = (prefix: string): Partial<Options> => ({
    windowMs,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    store: new RedisRateLimitStore(redis, prefix, logger),
    passOnStoreError: true,
    handler: (_req, _res, next) =>
      next(new RateLimitError('Too many attempts. Please wait a few minutes and try again.')),
    validate: { singleCount: false },
  });

  const failedOnly: Partial<Options> = {
    // Count only failures: 401 (bad credentials) and 400 (malformed), not successes.
    skipSuccessfulRequests: true,
  };

  const loginLimits = [
    rateLimit({
      ...common('login-ip'),
      ...failedOnly,
      limit: maxFailedLogins * IP_FAILED_LOGIN_MULTIPLIER,
    }),
    rateLimit({
      ...common('login-email'),
      ...failedOnly,
      limit: maxFailedLogins,
      keyGenerator: (req) => emailKey(req.body),
    }),
  ];

  const authLimit = rateLimit({ ...common('auth-ip'), limit: max });
  // Candidate-facing invite routes (F06): own counter and a larger budget (shared NAT IPs).
  const publicLimit = rateLimit({ ...common('public-ip'), limit: config.candidates.rateLimitMax });

  return { loginLimits, authLimit, publicLimit };
}
