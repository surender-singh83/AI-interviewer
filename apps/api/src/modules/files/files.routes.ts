import { idParamSchema } from '@aiinterviewer/shared';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';

import type { AuthMiddleware } from '../../middleware/auth';
import { validate } from '../../middleware/validate';

import type { FilesController } from './files.controller';

const tokenParamSchema = z.object({
  token: z
    .string()
    .min(20)
    .max(512)
    .regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/, 'Invalid link'),
});

/** Mounted at `/api/v1/files`: the signed token is the credential (no session needed). */
export function createFilesRouter(deps: {
  controller: FilesController;
  limit: RequestHandler;
}): Router {
  const router = Router();
  router.get(
    '/:token',
    deps.limit,
    validate({ params: tokenParamSchema }),
    deps.controller.download,
  );
  return router;
}

/** Mounted at `/api/v1/candidates/:id/resume/link`, before the candidates router. */
export function createResumeLinkRouter(deps: {
  controller: FilesController;
  auth: AuthMiddleware;
}): Router {
  const router = Router({ mergeParams: true });
  router.get(
    '/',
    deps.auth.requireAuth,
    deps.auth.requireRole('ADMIN', 'RECRUITER'),
    validate({ params: idParamSchema }),
    deps.controller.resumeLink,
  );
  return router;
}
