import cors from 'cors';
import type { RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';

import type { AppConfig } from '../config';
import { ForbiddenError, RateLimitError } from '../lib/errors';

import { REQUEST_ID_HEADER } from './request-logger';

/**
 * F12-S2 — the API serves JSON and file downloads only, so its CSP allows nothing to load or run,
 * and no page may frame it. Helmet adds HSTS, nosniff, Referrer-Policy: no-referrer, COOP/CORP.
 * Swagger UI (non-production only) gets helmet's default CSP instead, see `docsSecurityHeaders`.
 */
export const API_CSP_DIRECTIVES = {
  defaultSrc: ["'none'"],
  frameAncestors: ["'none'"],
  baseUri: ["'none'"],
  formAction: ["'none'"],
};

/** Helmet's default (self-only) CSP for the Swagger UI page, replacing the strict API policy. */
export const docsSecurityHeaders: RequestHandler = helmet.contentSecurityPolicy({
  useDefaults: true,
});

/** Security headers (helmet) + CORS allow-list from CORS_ORIGINS. Cookies need credentials. */
export function securityHeaders(config: Pick<AppConfig, 'corsOrigins'>): RequestHandler[] {
  const allowed = new Set(config.corsOrigins);
  return [
    helmet({
      contentSecurityPolicy: { useDefaults: false, directives: API_CSP_DIRECTIVES },
      strictTransportSecurity: { maxAge: 63_072_000, includeSubDomains: true },
    }),
    cors({
      origin(origin, callback) {
        // No Origin header = same-origin or non-browser client (curl, server-to-server).
        if (!origin || allowed.has(origin)) callback(null, true);
        else callback(new ForbiddenError('Origin not allowed'));
      },
      credentials: true,
      exposedHeaders: [REQUEST_ID_HEADER],
    }),
  ];
}

/**
 * Basic global limit per client IP (in-memory). Auth and other sensitive routes get stricter,
 * Redis-backed limits in F04-S9 / F12-S10.
 */
export function globalRateLimit(config: Pick<AppConfig, 'rateLimit'>): RequestHandler {
  return rateLimit({
    windowMs: config.rateLimit.windowMs,
    limit: config.rateLimit.max,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) => next(new RateLimitError()),
  });
}
