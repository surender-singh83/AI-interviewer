import { describe, expect, it } from 'vitest';

import {
  emailSchema,
  loginRequestSchema,
  paginationQuerySchema,
  signupRequestSchema,
  updateOrgUserRequestSchema,
} from '../auth';

describe('emailSchema', () => {
  it('trims and lowercases', () => {
    expect(emailSchema.parse('  Jane.Doe@Example.COM ')).toBe('jane.doe@example.com');
  });

  it('rejects invalid addresses with a friendly message', () => {
    const result = emailSchema.safeParse('not-an-email');
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe('Enter a valid email address');
  });
});

describe('signupRequestSchema', () => {
  const valid = {
    orgName: 'Acme Corp',
    name: 'Jane Doe',
    email: 'jane.doe@example.com',
    password: 'a-long-password',
  };

  it('accepts a valid signup', () => {
    expect(signupRequestSchema.parse(valid)).toEqual(valid);
  });

  it('requires a password of at least 10 characters', () => {
    const result = signupRequestSchema.safeParse({ ...valid, password: 'short' });
    expect(result.error?.issues[0]).toMatchObject({
      path: ['password'],
      message: 'Use at least 10 characters',
    });
  });
});

describe('loginRequestSchema', () => {
  it('does not apply new-password rules to login (old passwords keep working)', () => {
    expect(loginRequestSchema.safeParse({ email: 'a@example.com', password: 'x' }).success).toBe(
      true,
    );
  });
});

describe('updateOrgUserRequestSchema', () => {
  it('requires at least one field', () => {
    expect(updateOrgUserRequestSchema.safeParse({}).success).toBe(false);
    expect(updateOrgUserRequestSchema.safeParse({ role: 'VIEWER' }).success).toBe(true);
  });
});

describe('paginationQuerySchema', () => {
  it('coerces query strings and applies defaults', () => {
    expect(paginationQuerySchema.parse({ page: '2' })).toEqual({ page: 2, pageSize: 20 });
    expect(paginationQuerySchema.safeParse({ pageSize: '500' }).success).toBe(false);
  });
});
