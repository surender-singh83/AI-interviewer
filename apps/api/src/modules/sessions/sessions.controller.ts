import type {
  RecordSessionEventRequest,
  StartSessionRequest,
  SubmitSessionMessageRequest,
} from '@aiinterviewer/shared';
import type { Request, Response } from 'express';

import { toAppError } from '../../middleware/error-handler';
import { prefetchFirst, sendSse } from '../../lib/sse';
import { getCandidate } from '../candidate-access/candidate-access.middleware';

import { connectionIdOf } from './sessions.routes';
import type { SessionsService } from './sessions.service';

/** Shown when the reply fails after streaming began; the candidate can simply ask again. */
export const REPLY_FAILED_MESSAGE = 'The interviewer could not finish replying. Please try again.';

/**
 * The `event: error` payload of the reply stream: the same fields as the JSON error envelope.
 * Conflicts keep their message and `details.reason`; anything else gets a retry message (internal
 * messages, e.g. the recruiter-facing budget error, never reach the candidate).
 */
function replyStreamError(req: Request, err: unknown) {
  const appError = toAppError(err);
  if (appError.status >= 500) req.log.error({ err }, 'Interview reply stream failed');
  const conflict = appError.status === 409;
  return {
    code: appError.code,
    message: conflict ? appError.message : REPLY_FAILED_MESSAGE,
    ...(conflict && appError.details !== undefined ? { details: appError.details } : {}),
    requestId: String(req.id),
  };
}

export function createSessionsController(service: SessionsService) {
  const start = async (req: Request<unknown, unknown, StartSessionRequest>, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(
      await service.start(getCandidate(req), {
        connectionId: connectionIdOf(res),
        takeOver: req.body.takeOver,
      }),
    );
  };

  /** POST /session/heartbeat — 204 while this tab holds the interview, 409 once it does not. */
  const heartbeat = async (req: Request, res: Response) => {
    await service.heartbeat(getCandidate(req), connectionIdOf(res));
    res.status(204).end();
  };

  const submitMessage = async (
    req: Request<unknown, unknown, SubmitSessionMessageRequest>,
    res: Response,
  ) => {
    res.setHeader('Cache-Control', 'no-store');
    res
      .status(201)
      .json(await service.submitAnswer(getCandidate(req), req.body.content, connectionIdOf(res)));
  };

  /**
   * GET /session/stream — the interviewer's next message as SSE: `text` events as it is written,
   * then `done` with the saved state, then `end`. Errors before the first token (409, model down)
   * are normal JSON errors; later ones arrive as `event: error`.
   */
  const stream = async (req: Request, res: Response) => {
    const replies = await prefetchFirst(
      service.streamReply(getCandidate(req), connectionIdOf(res)),
    );
    await sendSse(req, res, replies, (err) => replyStreamError(req, err));
  };

  /** POST /session/end — the candidate ends the interview; returns the final state. */
  const end = async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await service.end(getCandidate(req), connectionIdOf(res)));
  };

  /** POST /session/events — telemetry from the browser (S13); 204 whether stored or capped. */
  const recordEvent = async (
    req: Request<unknown, unknown, RecordSessionEventRequest>,
    res: Response,
  ) => {
    await service.recordEvent(getCandidate(req), req.body, connectionIdOf(res));
    res.status(204).end();
  };

  return { start, heartbeat, submitMessage, stream, end, recordEvent };
}

export type SessionsController = ReturnType<typeof createSessionsController>;
