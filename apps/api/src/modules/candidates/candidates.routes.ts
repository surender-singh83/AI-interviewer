import { RESUME_UPLOAD_MAX_BYTES } from '@aiinterviewer/shared';
import { Router } from 'express';

import type { AuthMiddleware } from '../../middleware/auth';
import { singleFileUpload } from '../../middleware/upload';
import { validate } from '../../middleware/validate';

import type { CandidatesController } from './candidates.controller';
import {
  createCandidateRequestSchema,
  idParamSchema,
  listCandidatesQuerySchema,
  updateCandidateRequestSchema,
} from './candidates.schemas';

/**
 * Mounted at `/api/v1/candidates`. Every signed-in role can list candidates; the detail (contact
 * details, resume) and every change need ADMIN or RECRUITER.
 */
export function createCandidatesRouter(deps: {
  controller: CandidatesController;
  auth: AuthMiddleware;
}): Router {
  const { controller, auth } = deps;
  const recruiter = auth.requireRole('ADMIN', 'RECRUITER');
  const byId = validate({ params: idParamSchema });
  const router = Router();

  router.use(auth.requireAuth);

  router.get('/', validate({ query: listCandidatesQuerySchema }), controller.list);
  router.post('/', recruiter, validate({ body: createCandidateRequestSchema }), controller.create);
  router.get('/:id', recruiter, byId, controller.get);
  router.patch(
    '/:id',
    recruiter,
    validate({ params: idParamSchema, body: updateCandidateRequestSchema }),
    controller.update,
  );
  router.delete('/:id', recruiter, byId, controller.erase);
  router.post(
    '/:id/resume',
    recruiter,
    byId,
    singleFileUpload('file', RESUME_UPLOAD_MAX_BYTES),
    controller.uploadResume,
  );
  router.get('/:id/resume', recruiter, byId, controller.downloadResume);

  return router;
}
