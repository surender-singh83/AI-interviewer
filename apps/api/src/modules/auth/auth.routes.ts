import { Router, type RequestHandler } from 'express';

import type { AuthMiddleware } from '../../middleware/auth';
import { validate } from '../../middleware/validate';

import type { AuthController } from './auth.controller';
import {
  forgotPasswordRequestSchema,
  loginRequestSchema,
  resetPasswordRequestSchema,
  signupRequestSchema,
} from './auth.schemas';

/**
 * Mounted at `/api/v1/auth`. The refresh cookie is scoped to this path, so only these routes
 * ever receive it. Rate limits run before validation so malformed floods are counted too.
 */
export function createAuthRouter(deps: {
  controller: AuthController;
  auth: AuthMiddleware;
  loginLimits: RequestHandler[];
  authLimit: RequestHandler;
}): Router {
  const { controller, auth, loginLimits, authLimit } = deps;
  const router = Router();

  router.post('/signup', authLimit, validate({ body: signupRequestSchema }), controller.signup);
  router.post('/login', ...loginLimits, validate({ body: loginRequestSchema }), controller.login);
  router.post('/refresh', controller.refresh);
  router.post('/logout', controller.logout);
  router.get('/me', auth.requireAuth, controller.me);
  router.post(
    '/forgot-password',
    authLimit,
    validate({ body: forgotPasswordRequestSchema }),
    controller.forgotPassword,
  );
  router.post(
    '/reset-password',
    authLimit,
    validate({ body: resetPasswordRequestSchema }),
    controller.resetPassword,
  );

  return router;
}
