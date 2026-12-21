import {
  API_V1_PREFIX,
  apiErrorResponseSchema,
  SESSION_CONNECTION_HEADER,
  sessionStateSchema,
  type RecordSessionEventRequest,
  type SessionState,
} from '@aiinterviewer/shared';
import { z } from 'zod';

import { apiRequest, getApiBaseUrl, noContent } from './client';
import { ApiError, CLIENT_ERROR_CODES, errorCodeForStatus } from './errors';
import { readSse } from './sse';

// Live interview (F09-S10). Candidate-facing: the candidate cookie authenticates, so a 401 is a
// real answer (never a staff session refresh). Every call names this browser tab (F09-S8).

const SESSION = `${API_V1_PREFIX}/session`;
const tab = (connectionId: string) => ({ [SESSION_CONNECTION_HEADER]: connectionId });

/** Creates or resumes the interview; `takeOver` moves it to this tab from another one. */
export function startInterviewSession(connectionId: string, takeOver = false) {
  return apiRequest(`${SESSION}/start`, {
    method: 'POST',
    body: { takeOver },
    headers: tab(connectionId),
    schema: sessionStateSchema,
    skipAuthRefresh: true,
  });
}

/**
 * Stores the candidate's answer; the interviewer's reply is then fetched with the stream.
 * `signal` stops waiting (S12: the browser went offline); the request may still have arrived.
 */
export function submitInterviewAnswer(connectionId: string, content: string, signal?: AbortSignal) {
  return apiRequest(`${SESSION}/messages`, {
    method: 'POST',
    signal,
    body: { content },
    headers: tab(connectionId),
    schema: sessionStateSchema,
    skipAuthRefresh: true,
  });
}

/** Keeps this tab the holder of the interview while the candidate is typing. */
export function sendInterviewHeartbeat(connectionId: string) {
  return apiRequest(`${SESSION}/heartbeat`, {
    method: 'POST',
    headers: tab(connectionId),
    schema: noContent,
    skipAuthRefresh: true,
  });
}

/**
 * Ends the interview early (S11): the interviewer writes a short closing, and the final state
 * comes back. Ending an interview that has already ended returns its state.
 */
export function endInterviewSession(connectionId: string) {
  return apiRequest(`${SESSION}/end`, {
    method: 'POST',
    headers: tab(connectionId),
    schema: sessionStateSchema,
    skipAuthRefresh: true,
  });
}

/**
 * F09-S13 — reports a telemetry event (tab hidden / visible, paste length). Best effort: never
 * throws, never blocks the interview. `keepalive` lets the request finish while the tab is being
 * hidden or closed, which `apiRequest` does not offer.
 */
export async function recordInterviewEvent(
  connectionId: string,
  event: RecordSessionEventRequest,
): Promise<boolean> {
  try {
    const res = await fetch(`${getApiBaseUrl()}${SESSION}/events`, {
      method: 'POST',
      headers: { ...tab(connectionId), 'Content-Type': 'application/json' },
      body: JSON.stringify(event),
      credentials: 'include',
      cache: 'no-store',
      keepalive: true,
    });
    return res.ok;
  } catch {
    return false;
  }
}

export type ReplyEvent = { type: 'text'; text: string } | { type: 'done'; state: SessionState };

const replyDataSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string() }),
  z.object({ type: z.literal('done'), state: sessionStateSchema }),
]);

/** The error envelope fields sent in an `event: error` after streaming began. */
const streamErrorSchema = apiErrorResponseSchema.shape.error.partial({ requestId: true });

const invalidResponse = (status: number) =>
  new ApiError({
    status,
    code: CLIENT_ERROR_CODES.INVALID_RESPONSE,
    message: 'The server sent an unexpected response.',
  });

/**
 * Streams the interviewer's next message: `text` events as it is written, then `done` with the
 * saved state. Errors before the first token arrive as a normal JSON error (`ApiError` with its
 * status); errors after it as `event: error` (status 409 for conflicts, otherwise 503). A stream
 * that ends without `done` is an error too: the reply was not saved, so any shown text must go.
 *
 * Unlike `apiRequest`, the signal really aborts the request: closing the stream stops the model.
 */
export async function* streamInterviewReply(
  connectionId: string,
  signal?: AbortSignal,
): AsyncGenerator<ReplyEvent> {
  let res: Response;
  try {
    res = await fetch(`${getApiBaseUrl()}${SESSION}/stream`, {
      headers: { ...tab(connectionId), Accept: 'text/event-stream' },
      credentials: 'include',
      cache: 'no-store',
      signal,
    });
  } catch (err) {
    if (signal?.aborted) throw signal.reason;
    throw new ApiError({
      status: 0,
      code: CLIENT_ERROR_CODES.NETWORK_ERROR,
      message: 'Could not reach the server. Check your connection and try again.',
      cause: err,
    });
  }

  if (!res.ok || !res.body) {
    const json: unknown = await res.json().catch(() => undefined);
    const envelope = apiErrorResponseSchema.safeParse(json);
    throw new ApiError(
      envelope.success
        ? { status: res.status, ...envelope.data.error }
        : {
            status: res.status,
            code: errorCodeForStatus(res.status),
            message: `Request failed with status ${res.status}.`,
          },
    );
  }

  let finished = false;
  try {
    for await (const { event, data } of readSse(res.body)) {
      if (event === 'error') {
        const parsed = streamErrorSchema.safeParse(JSON.parse(data));
        if (!parsed.success) throw invalidResponse(res.status);
        throw new ApiError({ status: parsed.data.code === 'CONFLICT' ? 409 : 503, ...parsed.data });
      }
      if (event === 'end') break;
      const parsed = replyDataSchema.safeParse(JSON.parse(data));
      if (!parsed.success) throw invalidResponse(res.status);
      if (parsed.data.type === 'done') finished = true;
      yield parsed.data;
    }
  } catch (err) {
    if (signal?.aborted) throw signal.reason;
    if (err instanceof ApiError) throw err;
    throw new ApiError({
      status: 0,
      code: CLIENT_ERROR_CODES.NETWORK_ERROR,
      message: 'The connection was interrupted. Please try again.',
      cause: err,
    });
  }
  if (!finished) {
    throw new ApiError({
      status: 0,
      code: CLIENT_ERROR_CODES.NETWORK_ERROR,
      message: 'The connection was interrupted. Please try again.',
    });
  }
}
