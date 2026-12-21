import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '../errors';
import { applyServerFieldErrors, getValidationIssues } from '../form-errors';

const validationError = new ApiError({
  status: 400,
  code: 'VALIDATION_ERROR',
  message: 'Request validation failed',
  details: [
    { location: 'body', path: 'message', message: 'Too small', code: 'too_small' },
    { location: 'query', path: 'page', message: 'Expected number', code: 'invalid_type' },
  ],
  requestId: 'r',
});

describe('getValidationIssues', () => {
  it('returns the issues of a VALIDATION_ERROR', () => {
    expect(getValidationIssues(validationError)).toHaveLength(2);
  });

  it('returns [] for other errors and malformed details', () => {
    expect(getValidationIssues(new Error('x'))).toEqual([]);
    expect(
      getValidationIssues(new ApiError({ status: 404, code: 'NOT_FOUND', message: 'x' })),
    ).toEqual([]);
    expect(
      getValidationIssues(
        new ApiError({ status: 400, code: 'VALIDATION_ERROR', message: 'x', details: 'nope' }),
      ),
    ).toEqual([]);
  });
});

describe('applyServerFieldErrors', () => {
  it('sets body issues on fields and ignores other locations', () => {
    const setError = vi.fn();

    expect(applyServerFieldErrors(validationError, setError)).toBe(true);
    expect(setError).toHaveBeenCalledTimes(1);
    expect(setError).toHaveBeenCalledWith('message', { type: 'server', message: 'Too small' });
  });

  it('returns false when nothing maps to a field', () => {
    const setError = vi.fn();

    expect(applyServerFieldErrors(new Error('boom'), setError)).toBe(false);
    expect(setError).not.toHaveBeenCalled();
  });
});
