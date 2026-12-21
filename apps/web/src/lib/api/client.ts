import { API_V1_PREFIX, apiErrorResponseSchema } from '@aiinterviewer/shared';
import { z } from 'zod';

import { ApiError, CLIENT_ERROR_CODES, errorCodeForStatus } from './errors';

type QueryValue = string | number | boolean | null | undefined;

export interface ApiRequestOptions<TSchema extends z.ZodType> {
  /** Validates the success body; the return type is inferred from it. */
  schema: TSchema;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Serialised as JSON, except FormData, which is sent as multipart (file uploads). */
  body?: unknown;
  /** `null`/`undefined` values are dropped. */
  query?: Record<string, QueryValue>;
  headers?: HeadersInit;
  signal?: AbortSignal;
  /**
   * Non-2xx statuses whose body is a normal response rather than an error envelope,
   * e.g. 503 from `/health/ready` still returns the readiness report.
   */
  acceptStatuses?: readonly number[];
  /** Overrides `NEXT_PUBLIC_API_URL` (tests). */
  baseUrl?: string;
  /** Don't attempt a session refresh on 401 (auth endpoints, where 401 is a real answer). */
  skipAuthRefresh?: boolean;
}

/** Base URL of the Express API. Validated at build/dev start by `src/env.ts`; checked again here for tests. */
export function getApiBaseUrl(): string {
  const url = process.env.NEXT_PUBLIC_API_URL;
  if (!url) {
    throw new Error('NEXT_PUBLIC_API_URL is not set. Copy apps/web/.env.example to .env.local.');
  }
  return url.replace(/\/+$/, '');
}

function buildUrl(baseUrl: string, path: string, query?: Record<string, QueryValue>): string {
  const base = baseUrl.replace(/\/+$/, '');
  const url = new URL(`${base}${path.startsWith('/') ? path : `/${path}`}`);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== null && value !== undefined) url.searchParams.set(key, String(value));
  }
  return url.toString();
}

async function readJson(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * Rejects with `signal.reason` as soon as the signal aborts, without aborting the fetch itself.
 *
 * We deliberately never hand the signal to `fetch`: browser extensions that wrap `window.fetch`
 * (security/ad-block tools) often leave the aborted promise unhandled, which surfaces as
 * "Uncaught (in promise) AbortError" whenever TanStack Query cancels a request (unmount,
 * Strict Mode, navigation). Abandoning the request costs only a small JSON response.
 */
function abandonOnAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  promise.catch(() => {}); // we may stop listening; never leave its rejection unhandled
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/** For endpoints that answer 204 No Content. */
export const noContent = z.undefined();

let refreshing: Promise<boolean> | null = null;

/**
 * Rotates the session cookies via `POST /auth/refresh`. Concurrent callers share one request
 * (single-flight), so a burst of 401s triggers a single refresh. Resolves false on failure.
 */
export function refreshSession(baseUrl?: string): Promise<boolean> {
  refreshing ??= sendOnce(`${API_V1_PREFIX}/auth/refresh`, {
    method: 'POST',
    schema: noContent,
    baseUrl,
  })
    .then(
      () => true,
      () => false,
    )
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

/**
 * The single way the web app talks to the API: JSON in/out, cookies included, typed result,
 * and every failure surfaced as an `ApiError`. `signal` cancels the call for the caller
 * (rejects with `signal.reason`); see `abandonOnAbort` for why the network request itself is not aborted.
 *
 * Silent refresh (F04-S11): in the browser, a 401 triggers one session refresh and one retry.
 * The retry happens even if this tab's refresh failed — another tab may have just rotated the
 * cookies (the API rejects the second, concurrent use of the same refresh token).
 */
export async function apiRequest<TSchema extends z.ZodType>(
  path: string,
  options: ApiRequestOptions<TSchema>,
): Promise<z.infer<TSchema>> {
  try {
    return await sendOnce(path, options);
  } catch (err) {
    const canRefresh = typeof window !== 'undefined' && !options.skipAuthRefresh;
    if (!canRefresh || !(err instanceof ApiError) || err.status !== 401) throw err;
    await refreshSession(options.baseUrl);
    return sendOnce(path, options);
  }
}

async function sendOnce<TSchema extends z.ZodType>(
  path: string,
  options: ApiRequestOptions<TSchema>,
): Promise<z.infer<TSchema>> {
  const { schema, method = 'GET', body, query, signal, acceptStatuses = [] } = options;
  const headers = new Headers(options.headers);
  headers.set('Accept', 'application/json');
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  // For FormData the browser sets multipart Content-Type with its boundary itself.
  if (body !== undefined && !isForm) headers.set('Content-Type', 'application/json');

  signal?.throwIfAborted();

  const request = fetch(buildUrl(options.baseUrl ?? getApiBaseUrl(), path, query), {
    method,
    headers,
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    // Auth lives in httpOnly cookies (CLAUDE.md), so they must travel cross-origin.
    credentials: 'include',
    cache: 'no-store',
  });

  let res: Response;
  try {
    res = signal ? await abandonOnAbort(request, signal) : await request;
  } catch (err) {
    if (signal?.aborted && err === signal.reason) throw err;
    throw new ApiError({
      status: 0,
      code: CLIENT_ERROR_CODES.NETWORK_ERROR,
      message: 'Could not reach the server. Check your connection and try again.',
      cause: err,
    });
  }

  const json = await readJson(res);
  signal?.throwIfAborted();
  const requestId = res.headers.get('x-request-id') ?? undefined;

  if (!res.ok && !acceptStatuses.includes(res.status)) {
    const envelope = apiErrorResponseSchema.safeParse(json);
    if (envelope.success) {
      throw new ApiError({ status: res.status, ...envelope.data.error });
    }
    throw new ApiError({
      status: res.status,
      code: errorCodeForStatus(res.status),
      message: `Request failed with status ${res.status}.`,
      requestId,
    });
  }

  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new ApiError({
      status: res.status,
      code: CLIENT_ERROR_CODES.INVALID_RESPONSE,
      message: 'The server sent an unexpected response.',
      details: parsed.error.issues,
      requestId,
    });
  }
  return parsed.data;
}
