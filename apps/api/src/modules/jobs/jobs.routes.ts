import { JD_UPLOAD_MAX_BYTES } from '@aiinterviewer/shared';
import { Router } from 'express';

import type { AuthMiddleware } from '../../middleware/auth';
import { singleFileUpload } from '../../middleware/upload';
import { validate } from '../../middleware/validate';

import type { JobsController } from './jobs.controller';
import {
  changeJobStatusRequestSchema,
  createJobRequestSchema,
  idParamSchema,
  listJobsQuerySchema,
  replaceJobSkillsRequestSchema,
  updateJobRequestSchema,
} from './jobs.schemas';

/**
 * Mounted at `/api/v1/jobs`. Every signed-in role can read; only ADMIN and RECRUITER can change
 * jobs (VIEWER is read-only).
 */
export function createJobsRouter(deps: {
  controller: JobsController;
  auth: AuthMiddleware;
}): Router {
  const { controller, auth } = deps;
  const canEdit = auth.requireRole('ADMIN', 'RECRUITER');
  const byId = validate({ params: idParamSchema });
  const router = Router();

  router.use(auth.requireAuth);

  router.get('/', validate({ query: listJobsQuerySchema }), controller.list);
  router.post('/', canEdit, validate({ body: createJobRequestSchema }), controller.create);
  router.get('/:id', byId, controller.get);
  router.patch(
    '/:id',
    canEdit,
    validate({ params: idParamSchema, body: updateJobRequestSchema }),
    controller.update,
  );
  router.post(
    '/:id/status',
    canEdit,
    validate({ params: idParamSchema, body: changeJobStatusRequestSchema }),
    controller.changeStatus,
  );
  router.put(
    '/:id/skills',
    canEdit,
    validate({ params: idParamSchema, body: replaceJobSkillsRequestSchema }),
    controller.replaceSkills,
  );
  router.post(
    '/:id/jd-upload',
    canEdit,
    byId,
    singleFileUpload('file', JD_UPLOAD_MAX_BYTES),
    controller.uploadJobDescription,
  );
  router.get('/:id/jd-file', byId, controller.downloadJobDescription);
  // AI suggestions (F07-S11): suggestions only, nothing is saved.
  router.post('/:id/extract-skills', canEdit, byId, controller.suggestSkills);

  return router;
}
