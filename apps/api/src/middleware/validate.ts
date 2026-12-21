import type { ValidationIssue } from '@aiinterviewer/shared';
import type { RequestHandler } from 'express';
import type { z } from 'zod';

import { ValidationError } from '../lib/errors';

type RequestSchemas = {
  body?: z.ZodType;
  query?: z.ZodType;
  params?: z.ZodType;
};

const LOCATIONS = ['params', 'query', 'body'] as const;

/**
 * Validates `req.params`, `req.query` and `req.body` against Zod schemas from packages/shared.
 * On success the parsed (coerced, trimmed, defaulted) values replace the raw ones, so handlers can
 * trust their input types. On failure every issue is reported as a 400 VALIDATION_ERROR.
 */
export function validate(schemas: RequestSchemas): RequestHandler {
  return (req, _res, next) => {
    const issues: ValidationIssue[] = [];
    const parsed: Partial<Record<(typeof LOCATIONS)[number], unknown>> = {};

    for (const location of LOCATIONS) {
      const schema = schemas[location];
      if (!schema) continue;
      const result = schema.safeParse(req[location] ?? {});
      if (result.success) {
        parsed[location] = result.data;
      } else {
        for (const issue of result.error.issues) {
          issues.push({
            location,
            path: issue.path.map(String).join('.'),
            message: issue.message,
            code: issue.code,
          });
        }
      }
    }

    if (issues.length > 0) {
      next(new ValidationError(issues));
      return;
    }

    if ('params' in parsed) req.params = parsed.params as typeof req.params;
    // Express 5 exposes req.query as a getter, so redefine it to hold the parsed value.
    if ('query' in parsed) {
      Object.defineProperty(req, 'query', {
        value: parsed.query,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
    if ('body' in parsed) req.body = parsed.body;
    next();
  };
}
