import { z } from 'zod';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiRequest } from '../client';

const BASE = 'http://api.test';
const schema = z.object({ ok: z.boolean() });

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
const unauthorized = () =>
  json({ error: { code: 'UNAUTHORIZED', message: 'Expired', requestId: 'r' } }, 401);

/** Routes fetch calls by path; each handler list is consumed in order. */
function mockApi(routes: Record<string, (() => Response)[]>) {
  const calls: string[] = [];
  const fn = vi.fn(async (input: string | URL | Request) => {
    const path = new URL(String(input)).pathname;
    calls.push(path);
    const next = routes[path]?.shift();
    if (!next) throw new Error(`Unexpected call to ${path}`);
    return next();
  });
  vi.stubGlobal('fetch', fn);
  return calls;
}

beforeEach(() => {
  vi.stubGlobal('window', {}); // silent refresh only runs in the browser
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('silent session refresh (F04-S11)', () => {
  it('refreshes once on 401 and retries the original request', async () => {
    const calls = mockApi({
      '/api/v1/org/users': [unauthorized, () => json({ ok: true })],
      '/api/v1/auth/refresh': [() => new Response(null, { status: 204 })],
    });

    await expect(apiRequest('/api/v1/org/users', { schema, baseUrl: BASE })).resolves.toEqual({
      ok: true,
    });
    expect(calls).toEqual(['/api/v1/org/users', '/api/v1/auth/refresh', '/api/v1/org/users']);
  });

  it('shares one refresh between concurrent 401s', async () => {
    const calls = mockApi({
      '/a': [unauthorized, () => json({ ok: true })],
      '/b': [unauthorized, () => json({ ok: true })],
      '/api/v1/auth/refresh': [() => new Response(null, { status: 204 })],
    });

    await Promise.all([
      apiRequest('/a', { schema, baseUrl: BASE }),
      apiRequest('/b', { schema, baseUrl: BASE }),
    ]);
    expect(calls.filter((c) => c === '/api/v1/auth/refresh')).toHaveLength(1);
  });

  it('still retries once when the refresh fails (another tab may have rotated the cookies)', async () => {
    mockApi({
      '/a': [unauthorized, () => json({ ok: true })],
      '/api/v1/auth/refresh': [unauthorized],
    });

    await expect(apiRequest('/a', { schema, baseUrl: BASE })).resolves.toEqual({ ok: true });
  });

  it('gives up with the 401 when the session is really gone', async () => {
    const calls = mockApi({
      '/a': [unauthorized, unauthorized],
      '/api/v1/auth/refresh': [unauthorized],
    });

    await expect(apiRequest('/a', { schema, baseUrl: BASE })).rejects.toMatchObject({
      status: 401,
    });
    expect(calls).toHaveLength(3); // no refresh loop
  });

  it('never refreshes for auth calls that opt out (a 401 is the real answer)', async () => {
    const calls = mockApi({ '/api/v1/auth/login': [unauthorized] });

    await expect(
      apiRequest('/api/v1/auth/login', { schema, baseUrl: BASE, skipAuthRefresh: true }),
    ).rejects.toMatchObject({ status: 401 });
    expect(calls).toEqual(['/api/v1/auth/login']);
  });

  it('does not refresh on the server (no browser cookies there)', async () => {
    vi.unstubAllGlobals();
    const calls = mockApi({ '/a': [unauthorized] });

    await expect(apiRequest('/a', { schema, baseUrl: BASE })).rejects.toMatchObject({
      status: 401,
    });
    expect(calls).toEqual(['/a']);
  });

  it('does not refresh for other errors', async () => {
    const calls = mockApi({
      '/a': [() => json({ error: { code: 'FORBIDDEN', message: 'No', requestId: 'r' } }, 403)],
    });

    await expect(apiRequest('/a', { schema, baseUrl: BASE })).rejects.toMatchObject({
      status: 403,
    });
    expect(calls).toEqual(['/a']);
  });
});
