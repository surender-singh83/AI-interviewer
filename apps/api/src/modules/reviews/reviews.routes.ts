import { Router } from 'express';

import type { AuthMiddleware } from '../../middleware/auth';
import { validate } from '../../middleware/validate';

import type { ReviewsController } from './reviews.controller';
import {
  createReviewNoteRequestSchema,
  idParamSchema,
  recordDecisionRequestSchema,
} from './reviews.schemas';

/** A 5,000-character note in a multi-byte script, with room to spare. */
export const REVIEW_BODY_LIMIT = '32kb';

interface RouterDeps {
  controller: ReviewsController;
  auth: AuthMiddleware;
}

/**
 * Mounted at `/api/v1/applications/:id`, before the applications router. Every signed-in role
 * reads notes; decisions and new notes need ADMIN or RECRUITER. Auth is per route so other
 * `/applications/:id/...` paths fall through untouched.
 */
export function createApplicationReviewsRouter({ controller, auth }: RouterDeps): Router {
  const router = Router({ mergeParams: true });
  const recruiter = auth.requireRole('ADMIN', 'RECRUITER');
  router.post(
    '/decision',
    auth.requireAuth,
    recruiter,
    validate({ params: idParamSchema, body: recordDecisionRequestSchema }),
    controller.recordDecision,
  );
  router.get('/notes', auth.requireAuth, validate({ params: idParamSchema }), controller.listNotes);
  router.post(
    '/notes',
    auth.requireAuth,
    recruiter,
    validate({ params: idParamSchema, body: createReviewNoteRequestSchema }),
    controller.addNote,
  );
  return router;
}
