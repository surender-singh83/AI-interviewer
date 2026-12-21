import { z } from 'zod';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiRequest, getApiBaseUrl } from '../client';
import { ApiError } from '../errors';
import { getHealthReady } from '../health';

const BASE = 'http://api.test';
const schema = z.object({ id: z.string() });

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function mockFetch(impl: () => Promise<Response>) {
  const fn = vi.fn<typeof fetch>(impl);
  vi.stubGlobal('fetch', fn);
  return fn;
}

async function captureError(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof ApiError) return err;
    throw err;
  }
  throw new Error('expected the request to fail');
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('apiRequest', () => {
  it('returns the parsed body and sends JSON with credentials', async () => {
    const fetchFn = mockFetch(async () => jsonResponse({ id: 'job_1' }, 201));

    const result = await apiRequest('/api/v1/jobs', {
      schema,
      method: 'POST',
      body: { title: 'Backend Engineer' },
      query: { page: 2, draft: undefined, q: null },
      baseUrl: BASE,
    });

    expect(result).toEqual({ id: 'job_1' });
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe(`${BASE}/api/v1/jobs?page=2`);
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('include');
    expect(init?.body).toBe(JSON.stringify({ title: 'Backend Engineer' }));
    const headers = new Headers(init?.headers);
    expect(headers.get('Content-Type')).toBe('application/json');
    expect(headers.get('Accept')).toBe('application/json');
  });

  it('omits Content-Type when there is no body', async () => {
    const fetchFn = mockFetch(async () => jsonResponse({ id: 'x' }));

    await apiRequest('health', { schema, baseUrl: `${BASE}/` });

    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe(`${BASE}/health`);
    expect(new Headers(init?.headers).has('Content-Type')).toBe(false);
  });

  it('maps the standard error envelope to ApiError', async () => {
    mockFetch(async () =>
      jsonResponse(
        {
          error: {
            code: 'NOT_FOUND',
            message: 'Job not found',
            details: { id: 'job_9' },
            requestId: 'req-1',
          },
        },
        404,
      ),
    );

    const err = await captureError(apiRequest('/api/v1/jobs/job_9', { schema, baseUrl: BASE }));

    expect(err).toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
      message: 'Job not found',
      details: { id: 'job_9' },
      requestId: 'req-1',
    });
  });

  it('keeps unknown server error codes', async () => {
    mockFetch(async () =>
      jsonResponse({ error: { code: 'QUOTA_EXCEEDED', message: 'Too many', requestId: 'r' } }, 402),
    );

    const err = await captureError(apiRequest('/x', { schema, baseUrl: BASE }));

    expect(err.code).toBe('QUOTA_EXCEEDED');
  });

  it('falls back to a status-derived code when the error body is not the envelope', async () => {
    mockFetch(
      async () =>
        new Response('<html>Bad gateway</html>', {
          status: 502,
          headers: { 'x-request-id': 'r2' },
        }),
    );

    const err = await captureError(apiRequest('/x', { schema, baseUrl: BASE }));

    expect(err).toMatchObject({ status: 502, code: 'SERVICE_UNAVAILABLE', requestId: 'r2' });
  });

  it('reports a network failure as NETWORK_ERROR with status 0', async () => {
    mockFetch(async () => {
      throw new TypeError('fetch failed');
    });

    const err = await captureError(apiRequest('/x', { schema, baseUrl: BASE }));

    expect(err).toMatchObject({ status: 0, code: 'NETWORK_ERROR' });
    expect(err.cause).toBeInstanceOf(TypeError);
  });

  it('rejects with the abort reason when cancelled mid-flight, without aborting fetch', async () => {
    let respond: (res: Response) => void = () => {};
    const fetchFn = mockFetch(() => new Promise<Response>((r) => (respond = r)));
    const controller = new AbortController();

    const call = apiRequest('/x', { schema, baseUrl: BASE, signal: controller.signal });
    controller.abort();

    await expect(call).rejects.toMatchObject({ name: 'AbortError' });
    // The signal never reaches fetch (extension fetch wrappers mishandle aborted promises).
    expect(fetchFn.mock.calls[0]![1]?.signal).toBeUndefined();
    respond(jsonResponse({ id: 'late' })); // the abandoned response settles harmlessly
  });

  it('does not call fetch when the signal is already aborted', async () => {
    const fetchFn = mockFetch(async () => jsonResponse({ id: 'x' }));
    const controller = new AbortController();
    controller.abort();

    await expect(
      apiRequest('/x', { schema, baseUrl: BASE, signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('still resolves normally with a signal that never aborts', async () => {
    mockFetch(async () => jsonResponse({ id: 'ok' }));

    await expect(
      apiRequest('/x', { schema, baseUrl: BASE, signal: new AbortController().signal }),
    ).resolves.toEqual({ id: 'ok' });
  });

  it('maps a network failure to NETWORK_ERROR even when a signal is passed', async () => {
    mockFetch(async () => {
      throw new TypeError('fetch failed');
    });

    const err = await captureError(
      apiRequest('/x', { schema, baseUrl: BASE, signal: new AbortController().signal }),
    );

    expect(err).toMatchObject({ status: 0, code: 'NETWORK_ERROR' });
  });

  it('rejects a success body that does not match the schema', async () => {
    mockFetch(async () => jsonResponse({ id: 42 }));

    const err = await captureError(apiRequest('/x', { schema, baseUrl: BASE }));

    expect(err).toMatchObject({ status: 200, code: 'INVALID_RESPONSE' });
    expect(err.details).toBeInstanceOf(Array);
  });

  it('parses accepted non-2xx statuses with the success schema', async () => {
    const report = {
      status: 'unavailable',
      checks: { database: 'up', redis: 'down' },
      timestamp: '2026-01-01T00:00:00.000Z',
    };
    vi.stubEnv('NEXT_PUBLIC_API_URL', BASE);
    mockFetch(async () => jsonResponse(report, 503));

    await expect(getHealthReady()).resolves.toEqual(report);
  });
});

describe('getApiBaseUrl', () => {
  it('trims trailing slashes', () => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost:4000//');
    expect(getApiBaseUrl()).toBe('http://localhost:4000');
  });

  it('fails clearly when the variable is missing', () => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', '');
    expect(() => getApiBaseUrl()).toThrow(/NEXT_PUBLIC_API_URL is not set/);
  });
});
