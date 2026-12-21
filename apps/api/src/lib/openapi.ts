import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';

import { registerAuthOpenApi } from '../modules/auth/auth.openapi';
import { registerCandidatesOpenApi } from '../modules/candidates/candidates.openapi';
import { registerEvaluationsOpenApi } from '../modules/evaluations/evaluations.openapi';
import { registerReportsOpenApi } from '../modules/reports/reports.openapi';
import { registerHealthOpenApi } from '../modules/health/health.openapi';
import { registerLlmOpenApi } from '../modules/llm/llm.openapi';
import { registerJobsOpenApi } from '../modules/jobs/jobs.openapi';
import { registerOrgOpenApi } from '../modules/org/org.openapi';
import { registerPingOpenApi } from '../modules/ping/ping.openapi';
import { registerSessionsOpenApi } from '../modules/sessions/sessions.openapi';
import { registerTemplatesOpenApi } from '../modules/templates/templates.openapi';

/** Builds the OpenAPI 3.1 document from every module's Zod schemas. Add new modules here. */
export function buildOpenApiDocument() {
  const registry = new OpenAPIRegistry();
  registerHealthOpenApi(registry);
  registerPingOpenApi(registry);
  registerAuthOpenApi(registry);
  registerOrgOpenApi(registry);
  registerJobsOpenApi(registry);
  registerCandidatesOpenApi(registry);
  registerLlmOpenApi(registry);
  registerTemplatesOpenApi(registry);
  registerSessionsOpenApi(registry);
  registerEvaluationsOpenApi(registry);
  registerReportsOpenApi(registry);

  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'AI Interviewer API',
      version: '0.1.0',
      description:
        'Errors use `{ error: { code, message, details?, requestId } }`; lists use ' +
        '`{ data, meta: { page, pageSize, total } }`. Business routes live under `/api/v1`.',
    },
  });
}
