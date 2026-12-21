import { consentRequestSchema, inviteTokenParamSchema } from '@aiinterviewer/shared';
import { Router, type RequestHandler } from 'express';

import { validate } from '../../middleware/validate';

import type { CandidateAccessController } from './candidate-access.controller';

/** Mounted at `/api/v1/public`: invite links, no staff session. Rate-limited per IP. */
export function createPublicInvitesRouter(deps: {
  controller: CandidateAccessController;
  publicLimit: RequestHandler;
}): Router {
  const { controller, publicLimit } = deps;
  const router = Router();

  router.use(publicLimit);
  router.get(
    '/invites/:token',
    validate({ params: inviteTokenParamSchema }),
    controller.viewInvite,
  );
  router.post(
    '/invites/:token/consent',
    validate({ params: inviteTokenParamSchema, body: consentRequestSchema }),
    controller.consent,
  );

  return router;
}

/** Mounted at `/api/v1/session`: routes for a candidate holding the session cookie. */
export function createCandidateSessionRouter(deps: {
  controller: CandidateAccessController;
}): Router {
  const router = Router();
  router.get('/', deps.controller.getSession);
  return router;
}
