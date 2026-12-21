import { Router } from 'express';

import type { AuthMiddleware } from '../../middleware/auth';
import { validate } from '../../middleware/validate';

import type { EvaluationsController } from './evaluations.controller';
import { idParamSchema, overrideSkillScoreRequestSchema } from './evaluations.schemas';

interface RouterDeps {
  controller: EvaluationsController;
  auth: AuthMiddleware;
}

/**
 * Mounted at `/api/v1/applications/:id/evaluation`, before the applications router (which is
 * ADMIN/RECRUITER only): every signed-in role can read; a re-run needs ADMIN or RECRUITER.
 */
export function createApplicationEvaluationRouter({ controller, auth }: RouterDeps): Router {
  const router = Router({ mergeParams: true });
  const byId = validate({ params: idParamSchema });
  router.use(auth.requireAuth);
  router.get('/', byId, controller.get);
  router.post('/rerun', auth.requireRole('ADMIN', 'RECRUITER'), byId, controller.rerun);
  return router;
}

/** Mounted at `/api/v1/skill-scores`: overrides need ADMIN or RECRUITER. */
export function createSkillScoresRouter({ controller, auth }: RouterDeps): Router {
  const router = Router();
  router.use(auth.requireAuth, auth.requireRole('ADMIN', 'RECRUITER'));
  router.post(
    '/:id/override',
    validate({ params: idParamSchema, body: overrideSkillScoreRequestSchema }),
    controller.override,
  );
  return router;
}
