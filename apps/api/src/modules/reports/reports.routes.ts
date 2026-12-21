import { Router } from 'express';

import type { AuthMiddleware } from '../../middleware/auth';
import { validate } from '../../middleware/validate';

import type { ReportsController } from './reports.controller';
import {
  idParamSchema,
  jobIdParamSchema,
  jobResultsQuerySchema,
  reviewQueueQuerySchema,
} from './reports.schemas';

interface RouterDeps {
  controller: ReportsController;
  auth: AuthMiddleware;
}

// F11 read endpoints: every signed-in role of the organisation (open question: restrict reports
// to a job's assigned recruiters later).

/** Mounted at `/api/v1/dashboard`. */
export function createDashboardRouter({ controller, auth }: RouterDeps): Router {
  const router = Router();
  router.use(auth.requireAuth);
  router.get('/summary', controller.summary);
  router.get('/review-queue', validate({ query: reviewQueueQuerySchema }), controller.reviewQueue);
  return router;
}

/** Mounted at `/api/v1/jobs/:jobId`, before the jobs router. */
export function createJobResultsRouter({ controller, auth }: RouterDeps): Router {
  const router = Router({ mergeParams: true });
  router.get(
    '/results',
    auth.requireAuth,
    validate({ params: jobIdParamSchema, query: jobResultsQuerySchema }),
    controller.jobResults,
  );
  return router;
}

/**
 * Mounted at `/api/v1/applications/:id`, before the applications router (ADMIN/RECRUITER only).
 * Auth is per route so other `/applications/:id/...` paths fall through untouched.
 */
export function createApplicationReportRouter({ controller, auth }: RouterDeps): Router {
  const router = Router({ mergeParams: true });
  const byId = validate({ params: idParamSchema });
  router.get('/report', auth.requireAuth, byId, controller.report);
  router.get('/report.pdf', auth.requireAuth, byId, controller.reportPdf);
  return router;
}
