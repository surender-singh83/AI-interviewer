import { ERROR_CODES } from '@aiinterviewer/shared';

import { AppError, ServiceUnavailableError } from '../../lib/errors';

// HTTP-facing errors raised by LlmService. Messages are safe to show to users.

/** The organisation used its monthly AI token budget (F07-S10). */
export class LlmBudgetExceededError extends AppError {
  constructor(details: { used: number; limit: number }) {
    super(
      402,
      ERROR_CODES.LLM_BUDGET_EXCEEDED,
      'Your organisation has reached its monthly AI usage limit. Contact your admin to raise it.',
      details,
    );
  }
}

/** The model declined to answer (stop reason "refusal"). */
export class LlmRefusedError extends AppError {
  constructor() {
    super(422, ERROR_CODES.LLM_REFUSED, 'The AI declined to answer this request.');
  }
}

/** Provider down, rate-limited, timed out, not configured, or an unusable answer. */
export class LlmUnavailableError extends ServiceUnavailableError {
  constructor(message = 'The AI service is not available right now. Try again in a minute.') {
    super(message);
  }
}

/** Structured output still invalid after the repair turn. Same 503 for HTTP callers. */
export class LlmUnusableAnswerError extends LlmUnavailableError {
  constructor() {
    super('The AI returned an unusable answer. Please try again.');
  }
}
