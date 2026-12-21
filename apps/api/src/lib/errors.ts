import { ERROR_CODES, type ErrorCode, type ValidationIssue } from '@aiinterviewer/shared';

/**
 * Base class for every expected error. Throw a subclass from any layer; the global error handler
 * turns it into `{ error: { code, message, details?, requestId } }`. Never set 4xx/5xx by hand.
 */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class BadRequestError extends AppError {
  constructor(message = 'Bad request', details?: unknown) {
    super(400, ERROR_CODES.BAD_REQUEST, message, details);
  }
}

export class ValidationError extends AppError {
  constructor(details: ValidationIssue[], message = 'Request validation failed') {
    super(400, ERROR_CODES.VALIDATION_ERROR, message, details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Authentication required') {
    super(401, ERROR_CODES.UNAUTHORIZED, message);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'You do not have permission to perform this action') {
    super(403, ERROR_CODES.FORBIDDEN, message);
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Resource not found') {
    super(404, ERROR_CODES.NOT_FOUND, message);
  }
}

export class ConflictError extends AppError {
  constructor(message = 'Resource conflict', details?: unknown) {
    super(409, ERROR_CODES.CONFLICT, message, details);
  }
}

export class PayloadTooLargeError extends AppError {
  constructor(message = 'Request body is too large') {
    super(413, ERROR_CODES.PAYLOAD_TOO_LARGE, message);
  }
}

export class RateLimitError extends AppError {
  constructor(message = 'Too many requests, please try again later') {
    super(429, ERROR_CODES.RATE_LIMITED, message);
  }
}

export class InternalError extends AppError {
  constructor(message = 'An unexpected error occurred') {
    super(500, ERROR_CODES.INTERNAL_ERROR, message);
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(message = 'Service temporarily unavailable') {
    super(503, ERROR_CODES.SERVICE_UNAVAILABLE, message);
  }
}
