import { z } from 'zod';

/** Machine-readable error codes returned in `error.code`. Clients should tolerate unknown codes. */
export const ERROR_CODES = {
  BAD_REQUEST: 'BAD_REQUEST',
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  RATE_LIMITED: 'RATE_LIMITED',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
  /** The organisation used its monthly AI token budget (F07). */
  LLM_BUDGET_EXCEEDED: 'LLM_BUDGET_EXCEEDED',
  /** The model declined to answer (F07). */
  LLM_REFUSED: 'LLM_REFUSED',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

/** One entry of `error.details` for VALIDATION_ERROR responses. */
export const validationIssueSchema = z.object({
  location: z.enum(['body', 'query', 'params', 'headers']),
  path: z.string(),
  message: z.string(),
  code: z.string(),
});

export type ValidationIssue = z.infer<typeof validationIssueSchema>;

/** Standard error envelope: `{ error: { code, message, details?, requestId } }`. */
export const apiErrorResponseSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
    requestId: z.string(),
  }),
});

export type ApiErrorResponse = z.infer<typeof apiErrorResponseSchema>;

export const paginationMetaSchema = z.object({
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  total: z.number().int().nonnegative(),
});

export type PaginationMeta = z.infer<typeof paginationMetaSchema>;

/** Standard list envelope: `{ data: [...], meta: { page, pageSize, total } }`. */
export function paginatedResponseSchema<TItem extends z.ZodType>(item: TItem) {
  return z.object({ data: z.array(item), meta: paginationMetaSchema });
}
