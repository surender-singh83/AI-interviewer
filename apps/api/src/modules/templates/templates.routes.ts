import { Router } from 'express';

import type { AuthMiddleware } from '../../middleware/auth';
import { validate } from '../../middleware/validate';

import type { TemplatesController } from './templates.controller';
import {
  approveTemplateRequestSchema,
  idParamSchema,
  jobIdParamSchema,
  regenerateQuestionRequestSchema,
  templateQuestionParamsSchema,
  updateTemplateRequestSchema,
} from './templates.schemas';

/**
 * Body limit for /templates. An edit sends the whole plan: up to 30 questions with signals and
 * hints is roughly 100 KB at the field maxima, more than the API-wide default.
 */
export const TEMPLATE_BODY_LIMIT = '512kb';

interface RouterDeps {
  controller: TemplatesController;
  auth: AuthMiddleware;
}

/**
 * Mounted at `/api/v1/jobs/:jobId/templates` (before the jobs router). Every signed-in role can
 * list; generating needs ADMIN or RECRUITER.
 */
export function createJobTemplatesRouter({ controller, auth }: RouterDeps): Router {
  const router = Router({ mergeParams: true });
  router.use(auth.requireAuth);
  router.get('/', validate({ params: jobIdParamSchema }), controller.list);
  router.post(
    '/generate',
    auth.requireRole('ADMIN', 'RECRUITER'),
    validate({ params: jobIdParamSchema }),
    controller.generate,
  );
  return router;
}

/** Mounted at `/api/v1/templates`. Every signed-in role can read; changes need ADMIN or RECRUITER. */
export function createTemplatesRouter({ controller, auth }: RouterDeps): Router {
  const router = Router();
  const editor = auth.requireRole('ADMIN', 'RECRUITER');
  router.use(auth.requireAuth);
  router.get('/:id', validate({ params: idParamSchema }), controller.get);
  router.get('/:id/status', validate({ params: idParamSchema }), controller.status);
  router.patch(
    '/:id',
    editor,
    validate({ params: idParamSchema, body: updateTemplateRequestSchema }),
    controller.update,
  );
  router.post(
    '/:id/questions/:questionId/regenerate',
    editor,
    validate({ params: templateQuestionParamsSchema, body: regenerateQuestionRequestSchema }),
    controller.regenerateQuestion,
  );
  router.post(
    '/:id/approve',
    editor,
    validate({ params: idParamSchema, body: approveTemplateRequestSchema }),
    controller.approve,
  );
  router.post('/:id/drafts', editor, validate({ params: idParamSchema }), controller.createDraft);
  return router;
}
