import { describe, expect, it } from 'vitest';

import { ApiError, CLIENT_ERROR_CODES } from '@/lib/api';

import {
  conflictReason,
  isNetworkError,
  isRetryableServerError,
  reconnectDelayMs,
  replyRetryDelayMs,
} from '../reconnect';

// F09-S12 — the rules behind reconnecting.

const network = new ApiError({
  status: 0,
  code: CLIENT_ERROR_CODES.NETWORK_ERROR,
  message: 'offline',
});
const conflict = (reason?: string) =>
  new ApiError({
    status: 409,
    code: 'CONFLICT',
    message: 'x',
    ...(reason ? { details: { reason } } : {}),
  });

describe('delays', () => {
  it('reconnects after 1, 2, 4, 8 s, then every 15 s', () => {
    expect([0, 1, 2, 3, 4, 5, 20].map(reconnectDelayMs)).toEqual([
      1000, 2000, 4000, 8000, 15000, 15000, 15000,
    ]);
  });

  it('retries a failed reply after 2, 4, 8 s', () => {
    expect([0, 1, 2].map(replyRetryDelayMs)).toEqual([2000, 4000, 8000]);
  });
});

describe('error kinds', () => {
  it('network errors are only those without any response', () => {
    expect(isNetworkError(network)).toBe(true);
    expect(isNetworkError(conflict())).toBe(false);
    expect(isNetworkError(new Error('x'))).toBe(false);
  });

  it('server errors (5xx) are retried, client errors are not', () => {
    expect(isRetryableServerError(new ApiError({ status: 503, code: 'X', message: 'x' }))).toBe(
      true,
    );
    expect(isRetryableServerError(conflict())).toBe(false);
    expect(isRetryableServerError(network)).toBe(false);
  });

  it('reads details.reason of a 409 only', () => {
    expect(conflictReason(conflict('SESSION_NOT_ACTIVE'))).toBe('SESSION_NOT_ACTIVE');
    expect(conflictReason(conflict())).toBeNull();
    expect(
      conflictReason(
        new ApiError({ status: 400, code: 'X', message: 'x', details: { reason: 'Y' } }),
      ),
    ).toBeNull();
  });
});
