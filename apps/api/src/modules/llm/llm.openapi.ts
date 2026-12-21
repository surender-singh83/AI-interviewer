import { API_V1_PREFIX, llmUsageQuerySchema, llmUsageResponseSchema } from '@aiinterviewer/shared';

import { errorResponse, type OpenAPIRegistry } from '../../lib/openapi-common';

const usageResponse = llmUsageResponseSchema.meta({ id: 'LlmUsageResponse' });

export function registerLlmOpenApi(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: `${API_V1_PREFIX}/llm/usage`,
    tags: ['AI usage'],
    summary: 'AI token usage for your organisation in one month, with the budget status (ADMIN)',
    request: { query: llmUsageQuerySchema },
    responses: {
      200: {
        description: 'Usage by feature and model',
        content: { 'application/json': { schema: usageResponse } },
      },
      400: errorResponse('Invalid month'),
      401: errorResponse('Not signed in'),
      403: errorResponse('Requires ADMIN'),
    },
  });
}
