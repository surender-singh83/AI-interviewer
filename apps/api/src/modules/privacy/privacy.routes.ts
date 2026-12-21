import {
  idParamSchema,
  listAuditLogsQuerySchema,
  scoreDistributionQuerySchema,
  updateOrgDataSettingsRequestSchema,
} from '@aiinterviewer/shared';
import { Router } from 'express';

import type { AuthMiddleware } from '../../middleware/auth';
import { validate } from '../../middleware/validate';

import type { PrivacyController } from './privacy.controller';

interface RouterDeps {
  controller: PrivacyController;
  auth: AuthMiddleware;
}

/** Mounted at `/api/v1/audit-logs` (ADMIN). */
export function createAuditLogsRouter({ controller, auth }: RouterDeps): Router {
  const router = Router();
  router.use(auth.requireAuth, auth.requireRole('ADMIN'));
  router.get('/', validate({ query: listAuditLogsQuerySchema }), controller.listAuditLogs);
  return router;
}

/** Mounted at `/api/v1/org/settings`, before the org router (ADMIN). */
export function createOrgSettingsRouter({ controller, auth }: RouterDeps): Router {
  const router = Router();
  router.use(auth.requireAuth, auth.requireRole('ADMIN'));
  router.get('/', controller.getSettings);
  router.patch(
    '/',
    validate({ body: updateOrgDataSettingsRequestSchema }),
    controller.updateSettings,
  );
  return router;
}

/** Mounted at `/api/v1/candidates/:id/export`, before the candidates router (ADMIN, RECRUITER). */
export function createCandidateExportRouter({ controller, auth }: RouterDeps): Router {
  const router = Router({ mergeParams: true });
  router.get(
    '/',
    auth.requireAuth,
    auth.requireRole('ADMIN', 'RECRUITER'),
    validate({ params: idParamSchema }),
    controller.exportCandidate,
  );
  return router;
}

/** Mounted at `/api/v1/insights`: the score-distribution report (ADMIN). */
export function createInsightsRouter({ controller, auth }: RouterDeps): Router {
  const router = Router();
  router.use(auth.requireAuth, auth.requireRole('ADMIN'));
  router.get(
    '/score-distribution',
    validate({ query: scoreDistributionQuerySchema }),
    controller.scoreDistribution,
  );
  return router;
}
