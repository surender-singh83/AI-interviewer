import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { setupIntegration } from '../../../test/integration/setup';
import { testConfig } from '../../../test/helpers';

const base = testConfig();
const ctx = setupIntegration({ candidates: { ...base.candidates, rateLimitMax: 3 } });

describe('candidate route rate limit', () => {
  it('limits invite lookups per IP with its own budget', async () => {
    const path = `/api/v1/public/invites/${'x'.repeat(43)}`;
    for (let i = 0; i < 3; i++) await request(ctx.app).get(path).expect(200);

    const limited = await request(ctx.app).get(path).expect(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');

    // Staff auth routes keep their own counter.
    await request(ctx.app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'jane.doe@example.com' })
      .expect(204);
  });
});
