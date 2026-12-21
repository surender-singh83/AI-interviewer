import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import { apiErrorResponseSchema } from '@aiinterviewer/shared';

export type { OpenAPIRegistry };

// Schemas become named OpenAPI components via Zod's `.meta({ id })` (no zod monkey-patching).
// Zod rejects duplicate ids, so define each named schema once, at module level.
const apiError = apiErrorResponseSchema.meta({ id: 'ApiError' });

/** Standard error response for path registrations: `responses: { 400: errorResponse('…') }`. */
export function errorResponse(description: string): ResponseConfig {
  return { description, content: { 'application/json': { schema: apiError } } };
}
