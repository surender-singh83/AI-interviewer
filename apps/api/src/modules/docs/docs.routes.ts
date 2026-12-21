import { Router } from 'express';
import swaggerUi from 'swagger-ui-express';

import { buildOpenApiDocument } from '../../lib/openapi';

/** OpenAPI JSON + Swagger UI. Mounted at /docs only when config.docsEnabled (non-production). */
export function createDocsRouter(): Router {
  const document = buildOpenApiDocument();

  const router = Router();
  router.get('/openapi.json', (_req, res) => {
    res.json(document);
  });
  router.use(
    '/',
    swaggerUi.serve,
    swaggerUi.setup(document, { customSiteTitle: 'AI Interviewer API' }),
  );
  return router;
}
