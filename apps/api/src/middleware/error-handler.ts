import type { ApiErrorResponse } from '@aiinterviewer/shared';
import type { ErrorRequestHandler, RequestHandler } from 'express';

import {
  AppError,
  BadRequestError,
  InternalError,
  NotFoundError,
  PayloadTooLargeError,
} from '../lib/errors';

/** Errors raised by express.json() carry a `type` such as `entity.parse.failed`. */
function isBodyParserError(err: unknown): err is Error & { type: string } {
  return err instanceof Error && typeof (err as { type?: unknown }).type === 'string';
}

/** Maps anything thrown to an AppError; unknown errors become a generic 500 (also used by SSE). */
export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (isBodyParserError(err)) {
    if (err.type === 'entity.too.large') return new PayloadTooLargeError();
    if (err.type === 'entity.parse.failed') return new BadRequestError('Malformed JSON body');
    return new BadRequestError('Invalid request body');
  }
  return new InternalError();
}

/** Turns unmatched routes into a standard 404. Mount after all routers. */
export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(new NotFoundError(`Route ${req.method} ${req.path} not found`));
};

/** Global error handler — the only place that writes error responses. Mount last. */
export const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }

  const appError = toAppError(err);
  if (appError.status >= 500) {
    // Log the original error (stack included) — the client only sees the generic message.
    req.log.error({ err }, 'Unhandled error');
  }

  const body: ApiErrorResponse = {
    error: {
      code: appError.code,
      message: appError.message,
      ...(appError.details === undefined ? {} : { details: appError.details }),
      requestId: String(req.id),
    },
  };
  res.status(appError.status).json(body);
};
