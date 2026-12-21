import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createOrg, createUser, DEFAULT_PASSWORD } from '../../../test/factories';
import { setupIntegration } from '../../../test/integration/setup';
import { testConfig } from '../../../test/helpers';

const base = testConfig().auth;
const ctx = setupIntegration({
  auth: { ...base, rateLimit: { windowMs: 60_000, maxFailedLogins: 5, max: 3 } },
});

const EMAIL = 'jane.doe@example.com';
const login = (email: string, password: string) =>
  request(ctx.app).post('/api/v1/auth/login').send({ email, password });

describe('auth rate limiting (S9)', () => {
  it('blocks the 6th failed login for an email within the window, even with the right password', async () => {
    const org = await createOrg(ctx.prisma);
    await createUser(ctx.prisma, { orgId: org.id, email: EMAIL });

    for (let i = 0; i < 5; i++) {
      await login(EMAIL, 'wrong-password').expect(401);
    }
    const sixth = await login(EMAIL, DEFAULT_PASSWORD);

    expect(sixth.status).toBe(429);
    expect(sixth.body.error.code).toBe('RATE_LIMITED');
    expect(sixth.headers['ratelimit']).toBeDefined();
  });

  it('counts per email case-insensitively, and leaves other emails alone', async () => {
    const org = await createOrg(ctx.prisma);
    await createUser(ctx.prisma, { orgId: org.id, email: 'other@example.com' });

    for (let i = 0; i < 5; i++) {
      await login(i % 2 ? EMAIL : EMAIL.toUpperCase(), 'wrong-password').expect(401);
    }
    await login(EMAIL, 'wrong-password').expect(429);

    await login('other@example.com', DEFAULT_PASSWORD).expect(200);
  });

  it('does not count successful logins', async () => {
    const org = await createOrg(ctx.prisma);
    await createUser(ctx.prisma, { orgId: org.id, email: EMAIL });

    for (let i = 0; i < 8; i++) {
      await login(EMAIL, DEFAULT_PASSWORD).expect(200);
    }
  });

  it('limits other unauthenticated auth routes per IP', async () => {
    for (let i = 0; i < 3; i++) {
      await request(ctx.app)
        .post('/api/v1/auth/forgot-password')
        .send({ email: `n${i}@example.com` })
        .expect(204);
    }
    await request(ctx.app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'n9@example.com' })
      .expect(429);
  });

  it('keeps the counters in Redis, without email addresses in the keys', async () => {
    await login(EMAIL, 'wrong-password').expect(401);

    const keys = await ctx.redis.keys('rl:*');
    expect(keys.some((k) => k.startsWith('rl:login-email:'))).toBe(true);
    expect(keys.join(' ')).not.toContain('example.com');
  });
});
