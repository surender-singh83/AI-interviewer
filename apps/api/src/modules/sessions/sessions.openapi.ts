import {
  API_V1_PREFIX,
  recordSessionEventRequestSchema,
  SESSION_CONNECTION_HEADER,
  sessionConnectionIdSchema,
  sessionStateSchema,
  startSessionRequestSchema,
  submitSessionMessageRequestSchema,
} from '@aiinterviewer/shared';
import { z } from 'zod';

import { errorResponse, type OpenAPIRegistry } from '../../lib/openapi-common';

const sessionState = sessionStateSchema.meta({ id: 'InterviewSessionState' });
const submitMessage = submitSessionMessageRequestSchema.meta({ id: 'SubmitSessionMessageRequest' });
const startSession = startSessionRequestSchema.meta({ id: 'StartSessionRequest' });
const recordEvent = recordSessionEventRequestSchema.meta({ id: 'RecordSessionEventRequest' });
const json = <T>(schema: T) => ({ content: { 'application/json': { schema } } });
/** S8: every route names the browser tab; one tab holds the interview, others are read-only. */
const headers = z.object({ [SESSION_CONNECTION_HEADER]: sessionConnectionIdSchema });
const openElsewhere = errorResponse(
  'Another tab holds the interview (details.reason SESSION_OPEN_ELSEWHERE): reopen via start',
);

/** Live interview routes (F09); all need the candidate session cookie. */
export function registerSessionsOpenApi(registry: OpenAPIRegistry): void {
  const tags = ['Interview session'];
  registry.registerPath({
    method: 'post',
    path: `${API_V1_PREFIX}/session/start`,
    tags,
    summary:
      'Start the interview, or resume it: returns state, timer and the full transcript. ' +
      'Finished interviews are returned read-only. If another browser tab holds the interview, ' +
      'the state comes back with openElsewhere: true and nothing changes; takeOver: true moves ' +
      'it to this tab.',
    request: { headers, body: { required: false, ...json(startSession) } },
    responses: {
      200: { description: 'Session state', ...json(sessionState) },
      400: errorResponse('Missing or invalid connection id header'),
      401: errorResponse('No or ended candidate session'),
      409: errorResponse('The job has no approved interview template'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: `${API_V1_PREFIX}/session/stream`,
    tags,
    summary:
      "The interviewer's next message (the opening, or the reply to the latest answer) as " +
      'Server-Sent Events: `data: {"type":"text","text":…}` while it is written, then ' +
      '`data: {"type":"done","state":InterviewSessionState}` once saved, then `event: end`. ' +
      'A failure after streaming began arrives as `event: error` with the error-envelope fields; ' +
      'nothing is saved, so the client can simply request the stream again.',
    request: { headers },
    responses: {
      200: {
        description: 'Event stream',
        content: { 'text/event-stream': { schema: { type: 'string' } } },
      },
      401: errorResponse('No or ended candidate session'),
      409: errorResponse(
        'No reply is pending, another tab holds the interview, or the session has not ' +
          'started, is paused or has ended (details.reason)',
      ),
      503: errorResponse('The model is unavailable; retry'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${API_V1_PREFIX}/session/messages`,
    tags,
    summary:
      "Submit the candidate's answer to the current question. Stored immediately; the " +
      "interviewer's reply follows on the stream.",
    request: { headers, body: { content: { 'application/json': { schema: submitMessage } } } },
    responses: {
      201: { description: 'Answer stored; state with turn INTERVIEWER', ...json(sessionState) },
      400: errorResponse('Empty or too long answer'),
      401: errorResponse('No or ended candidate session'),
      409: errorResponse(
        "Not the candidate's turn, another tab holds the interview, or the session has not " +
          'started or has ended (details.reason)',
      ),
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${API_V1_PREFIX}/session/heartbeat`,
    tags,
    summary:
      'Keeps this tab the holder of the interview while the candidate is typing (send every ' +
      '~15 s; the hold lapses SESSION_CONNECTION_TTL_SECONDS after the last request).',
    request: { headers },
    responses: {
      204: { description: 'This tab holds the interview' },
      400: errorResponse('Missing or invalid connection id header'),
      401: errorResponse('No or ended candidate session'),
      409: errorResponse(
        'Another tab holds the interview (SESSION_OPEN_ELSEWHERE), it has ended ' +
          '(SESSION_ENDED, e.g. the time ran out: reload the state via start) or it was paused ' +
          'for inactivity (SESSION_NOT_ACTIVE: start resumes it when the candidate continues)',
      ),
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${API_V1_PREFIX}/session/end`,
    tags,
    summary:
      'The candidate ends the interview early. The interviewer writes a short closing (it takes ' +
      'the place of a pending reply) and the session completes with endReason CANDIDATE_ENDED; ' +
      'if the model fails it completes without the closing. Calling it on an interview that has ' +
      'already ended returns that state unchanged.',
    request: { headers },
    responses: {
      200: { description: 'Final session state', ...json(sessionState) },
      400: errorResponse('Missing or invalid connection id header'),
      401: errorResponse('No or ended candidate session'),
      409: openElsewhere,
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${API_V1_PREFIX}/session/events`,
    tags,
    summary:
      'Browser telemetry for the running interview: the interview tab was hidden or shown again ' +
      '(with how long it was hidden), or text was pasted into the answer box (its length only, ' +
      'never the text). Stored for the recruiter report (F11); past MAX_CLIENT_EVENTS_PER_SESSION ' +
      'per interview, events are accepted but not stored. Not candidate activity.',
    request: { headers, body: { content: { 'application/json': { schema: recordEvent } } } },
    responses: {
      204: { description: 'Accepted' },
      400: errorResponse('Unknown event type, extra fields or invalid values'),
      401: errorResponse('No or ended candidate session'),
      409: errorResponse(
        'Another tab holds the interview, or it has not started or has ended (details.reason)',
      ),
    },
  });
}
