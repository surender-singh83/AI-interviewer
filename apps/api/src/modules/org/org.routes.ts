import { Router, type RequestHandler } from 'express';

import type { AuthMiddleware } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import type { AuthController } from '../auth/auth.controller';

import type { OrgController } from './org.controller';
import {
  acceptInviteRequestSchema,
  createInviteRequestSchema,
  idParamSchema,
  paginationQuerySchema,
  updateOrgUserRequestSchema,
} from './org.schemas';

/**
 * Mounted at `/api/v1/org`. Accepting an invite is public (the emailed token is the credential);
 * everything after the `requireAuth` + `requireRole('ADMIN')` line is admin-only.
 */
export function createOrgRouter(deps: {
  controller: OrgController;
  authController: AuthController;
  auth: AuthMiddleware;
  authLimit: RequestHandler;
}): Router {
  const { controller, authController, auth, authLimit } = deps;
  const router = Router();

  router.post(
    '/invites/accept',
    authLimit,
    validate({ body: acceptInviteRequestSchema }),
    authController.acceptInvite,
  );

  router.use(auth.requireAuth, auth.requireRole('ADMIN'));

  router.get('/users', validate({ query: paginationQuerySchema }), controller.listUsers);
  router.patch(
    '/users/:id',
    validate({ params: idParamSchema, body: updateOrgUserRequestSchema }),
    controller.updateUser,
  );
  router.get('/invites', controller.listInvites);
  router.post('/invites', validate({ body: createInviteRequestSchema }), controller.createInvite);
  router.delete('/invites/:id', validate({ params: idParamSchema }), controller.revokeInvite);

  return router;
}
