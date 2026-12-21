import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api';

import { queryKeys } from '../query-keys';
import { createQueryClient, shouldRetry } from '../query-client';

const apiError = (status: number) => new ApiError({ status, code: 'X', message: 'x' });

describe('shouldRetry', () => {
  it.each([0, 429, 500, 503])('retries status %i', (status) => {
    expect(shouldRetry(0, apiError(status))).toBe(true);
  });

  it.each([400, 401, 403, 404, 422])('does not retry client error %i', (status) => {
    expect(shouldRetry(0, apiError(status))).toBe(false);
  });

  it('stops after two retries', () => {
    expect(shouldRetry(1, apiError(503))).toBe(true);
    expect(shouldRetry(2, apiError(503))).toBe(false);
  });

  it('does not retry non-API errors (bugs)', () => {
    expect(shouldRetry(0, new TypeError('boom'))).toBe(false);
  });
});

describe('queryKeys', () => {
  it('nests specific keys under the resource key', () => {
    expect(queryKeys.health.live()).toEqual(['health', 'live']);
    expect(queryKeys.health.live().slice(0, 1)).toEqual(queryKeys.health.all);
  });
});

describe('createQueryClient 401 handling', () => {
  const fail401 = () => Promise.reject(apiError(401));

  it('sends staff to the login page when a query ends in 401', async () => {
    const onUnauthorized = vi.fn();
    const client = createQueryClient({ onUnauthorized });
    await client.fetchQuery({ queryKey: ['x'], queryFn: fail401, retry: false }).catch(() => {});
    expect(onUnauthorized).toHaveBeenCalledOnce();
  });

  it('leaves candidate-facing queries (meta.publicRoute) alone', async () => {
    const onUnauthorized = vi.fn();
    const client = createQueryClient({ onUnauthorized });
    await client
      .fetchQuery({ queryKey: ['y'], queryFn: fail401, retry: false, meta: { publicRoute: true } })
      .catch(() => {});
    expect(onUnauthorized).not.toHaveBeenCalled();
  });
});
