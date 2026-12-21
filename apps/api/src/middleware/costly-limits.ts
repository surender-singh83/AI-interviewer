import { createHash } from 'node:crypto';

import type { Request, RequestHandler, Router } from 'express';
import { ipKeyGenerator, rateLimit, type Options } from 'express-rate-limit';

import type { AppConfig } from '../config';
import { RateLimitError } from '../lib/errors';
import type { Logger } from '../lib/logger';
import { RedisRateLimitStore } from '../lib/rate-limit-store';
import type { Redis } from '../lib/redis';
import { readCookie } from '../modules/auth/auth.cookies';
import { CANDIDATE_SESSION_COOKIE } from '../modules/candidate-access/candidate-access.controller';

import type { AuthMiddleware } from './auth';

// F12-S10 — limits on the endpoints that cost money (model calls) or build large files, on top of
// the global per-IP limit, the auth/invite limits (F04-S9, F06) and the LLM budget (F07).
// Staff limits are per user; the live interview is limited per candidate session. Every limit is
// Redis-backed (shared by all API instances) and fails open if Redis is down.

const hash = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 32);

type Method = 'get' | 'post';

/** The documented table (see docs/security/rate-limits.md). Paths are relative to /api/v1. */
export const COSTLY_ROUTES: readonly { method: Method; path: string; limit: 'ai' | 'export' }[] = [
  { method: 'post', path: '/jobs/:jobId/templates/generate', limit: 'ai' },
  { method: 'post', path: '/templates/:id/questions/:questionId/regenerate', limit: 'ai' },
  { method: 'post', path: '/jobs/:id/extract-skills', limit: 'ai' },
  { method: 'post', path: '/applications/:id/evaluation/rerun', limit: 'ai' },
  { method: 'get', path: '/applications/:id/report.pdf', limit: 'export' },
  { method: 'get', path: '/candidates/:id/export', limit: 'export' },
];

export const SESSION_ROUTES: readonly string[] = ['/session/start', '/session/messages'];

export function registerCostlyLimits(
  v1: Router,
  deps: {
    config: Pick<AppConfig, 'costlyRateLimit'>;
    redis: Redis;
    logger: Logger;
    auth: AuthMiddleware;
  },
): void {
  const { windowMs, aiMax, exportMax, sessionMessagesMax } = deps.config.costlyRateLimit;
  const common = (prefix: string, message: string): Partial<Options> => ({
    windowMs,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    store: new RedisRateLimitStore(deps.redis, prefix, deps.logger),
    passOnStoreError: true,
    handler: (_req, _res, next) => next(new RateLimitError(message)),
    validate: { singleCount: false },
  });
  const byUser = (req: Request) => `u:${req.user?.id ?? 'anonymous'}`;

  const limits: Record<'ai' | 'export', RequestHandler> = {
    ai: rateLimit({
      ...common('ai-user', 'Too many AI requests. Please wait a few minutes and try again.'),
      limit: aiMax,
      keyGenerator: byUser,
    }),
    export: rateLimit({
      ...common('export-user', 'Too many downloads. Please wait a few minutes and try again.'),
      limit: exportMax,
      keyGenerator: byUser,
    }),
  };
  // Authenticate first so the limit counts per user (the module router authenticates again,
  // which is a cheap repeat of the same lookup and keeps every router self-contained).
  for (const route of COSTLY_ROUTES) {
    v1[route.method](route.path, deps.auth.requireAuth, limits[route.limit]);
  }

  const sessionLimit = rateLimit({
    ...common('session-msg', 'You are sending messages too quickly. Please wait a moment.'),
    limit: sessionMessagesMax,
    // The candidate session cookie (hashed: it is a credential); IP when there is none.
    keyGenerator: (req) => {
      const token = readCookie(req.cookies, CANDIDATE_SESSION_COOKIE);
      return token ? `s:${hash(token)}` : `ip:${ipKeyGenerator(req.ip ?? 'unknown')}`;
    },
  });
  for (const path of SESSION_ROUTES) v1.post(path, sessionLimit);
}
