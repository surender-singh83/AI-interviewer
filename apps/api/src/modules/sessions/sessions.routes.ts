import {
  recordSessionEventRequestSchema,
  SESSION_CONNECTION_HEADER,
  sessionConnectionIdSchema,
  startSessionRequestSchema,
  submitSessionMessageRequestSchema,
} from '@aiinterviewer/shared';
import { Router, type RequestHandler, type Response } from 'express';

import { ValidationError } from '../../lib/errors';
import { validate } from '../../middleware/validate';

import type { SessionsController } from './sessions.controller';

/**
 * S8 — every live-interview request names its browser tab in the `x-interview-connection`
 * header (a UUID). Stored in `res.locals.connectionId` for the controller.
 */
export const requireConnectionId: RequestHandler = (req, res, next) => {
  const result = sessionConnectionIdSchema.safeParse(req.get(SESSION_CONNECTION_HEADER));
  if (!result.success) {
    next(
      new ValidationError([
        {
          location: 'headers',
          path: SESSION_CONNECTION_HEADER,
          message: result.error.issues[0]?.message ?? 'Invalid connection id',
          code: result.error.issues[0]?.code ?? 'invalid_format',
        },
      ]),
    );
    return;
  }
  res.locals.connectionId = result.data;
  next();
};

export function connectionIdOf(res: Response): string {
  return res.locals.connectionId as string;
}

/**
 * Live interview routes (F09), mounted at `/api/v1/session` next to the candidate session
 * routes of F06. Every route needs the candidate session cookie and the tab's connection id.
 */
export function createInterviewSessionRouter(deps: {
  controller: SessionsController;
  requireCandidate: RequestHandler;
}): Router {
  const { controller } = deps;
  const router = Router();
  router.use(deps.requireCandidate);
  router.post(
    '/start',
    requireConnectionId,
    validate({ body: startSessionRequestSchema }),
    controller.start,
  );
  router.get('/stream', requireConnectionId, controller.stream);
  router.post(
    '/messages',
    requireConnectionId,
    validate({ body: submitSessionMessageRequestSchema }),
    controller.submitMessage,
  );
  router.post('/heartbeat', requireConnectionId, controller.heartbeat);
  router.post('/end', requireConnectionId, controller.end);
  router.post(
    '/events',
    requireConnectionId,
    validate({ body: recordSessionEventRequestSchema }),
    controller.recordEvent,
  );
  return router;
}

/**
 * Body limit for submitted answers: SESSION_ANSWER_MAX_LENGTH characters can take up to 4 bytes
 * each in UTF-8 (plus JSON escaping), more than the global limit allows in some environments.
 */
export const SESSION_MESSAGE_BODY_LIMIT = '32kb';
