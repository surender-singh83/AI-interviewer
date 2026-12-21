import { CLIENT_ERROR_CODES, isApiError } from '@/lib/api';

// F09-S12 — small pure rules behind reconnecting the live interview.

/** Waits between reconnect attempts: 1, 2, 4, 8 s, then every 15 s (woken early when online). */
export function reconnectDelayMs(attempt: number): number {
  return Math.min(15_000, 1_000 * 2 ** Math.max(0, attempt));
}

/** A failed reply (model busy, reply discarded) is retried this many times before "Try again". */
export const MAX_REPLY_RETRIES = 3;

/** Waits before retrying a failed reply: 2, 4, 8 s. */
export function replyRetryDelayMs(retry: number): number {
  return 2_000 * 2 ** Math.max(0, retry);
}

/** The request never got an answer (offline, connection dropped, stream cut). */
export function isNetworkError(err: unknown): boolean {
  return isApiError(err) && err.code === CLIENT_ERROR_CODES.NETWORK_ERROR;
}

/** A server-side failure worth retrying automatically (503 model unavailable, 5xx). */
export function isRetryableServerError(err: unknown): boolean {
  return isApiError(err) && err.status >= 500;
}

/** `details.reason` of a 409 from the session API, if any. */
export function conflictReason(err: unknown): string | null {
  if (!isApiError(err) || err.status !== 409) return null;
  const details = err.details as { reason?: unknown } | undefined;
  return typeof details?.reason === 'string' ? details.reason : null;
}
