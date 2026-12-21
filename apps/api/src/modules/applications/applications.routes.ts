import { CSV_IMPORT_MAX_BYTES } from '@aiinterviewer/shared';
import { Router } from 'express';

import type { AuthMiddleware } from '../../middleware/auth';
import { singleFileUpload } from '../../middleware/upload';
import { validate } from '../../middleware/validate';

import type { ApplicationsController } from './applications.controller';
import {
  changeApplicationStatusRequestSchema,
  createApplicationRequestSchema,
  idParamSchema,
  importCandidatesQuerySchema,
  jobIdParamSchema,
  listApplicationsQuerySchema,
} from './applications.schemas';

interface RouterDeps {
  controller: ApplicationsController;
  auth: AuthMiddleware;
}

/**
 * Mounted at `/api/v1/jobs/:jobId` (before the jobs router): a job's pipeline and CSV import.
 * Every signed-in role can read the pipeline; changes need ADMIN or RECRUITER.
 */
export function createJobApplicationsRouter({ controller, auth }: RouterDeps): Router {
  const recruiter = auth.requireRole('ADMIN', 'RECRUITER');
  const router = Router({ mergeParams: true });

  router.get(
    '/applications',
    auth.requireAuth,
    validate({ params: jobIdParamSchema, query: listApplicationsQuerySchema }),
    controller.list,
  );
  router.post(
    '/applications',
    auth.requireAuth,
    recruiter,
    validate({ params: jobIdParamSchema, body: createApplicationRequestSchema }),
    controller.create,
  );
  router.post(
    '/candidates/import',
    auth.requireAuth,
    recruiter,
    validate({ params: jobIdParamSchema, query: importCandidatesQuerySchema }),
    singleFileUpload('file', CSV_IMPORT_MAX_BYTES),
    controller.importCsv,
  );

  return router;
}

/** Mounted at `/api/v1/applications`: status changes and interview invites (ADMIN, RECRUITER). */
export function createApplicationsRouter({ controller, auth }: RouterDeps): Router {
  const byId = validate({ params: idParamSchema });
  const router = Router();

  router.use(auth.requireAuth, auth.requireRole('ADMIN', 'RECRUITER'));

  router.post(
    '/:id/status',
    validate({ params: idParamSchema, body: changeApplicationStatusRequestSchema }),
    controller.changeStatus,
  );
  router.post('/:id/invite', byId, controller.sendInvite);
  router.post('/:id/invite/revoke', byId, controller.revokeInvite);

  return router;
}
