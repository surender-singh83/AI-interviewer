import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { loginAgent } from '../../test/auth-helpers';
import { setupIntegration } from '../../test/integration/setup';
import { addCandidate, resultsJob } from '../../test/report-helpers';

// F12-S10 — per-user limits on exports / AI calls and per-session limits on the live interview.

const ctx = setupIntegration({
  costlyRateLimit: { windowMs: 60_000, aiMax: 2, exportMax: 2, sessionMessagesMax: 2 },
});

describe('costly endpoint limits', () => {
  it('limits exports per user, not per organisation', async () => {
    const f = await resultsJob(ctx);
    const c = await addCandidate(ctx, f, {
      firstName: 'Jane',
      lastName: 'Doe',
      scores: { pg: 3, node: 3, comms: 3 },
    });
    const pdf = `/api/v1/applications/${c.application.id}/report.pdf`;
    await f.recruiterAgent.get(pdf).expect(200);
    await f.recruiterAgent.get(`/api/v1/candidates/${c.candidate.id}/export`).expect(200);
    const limited = await f.recruiterAgent.get(pdf).expect(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
    expect(limited.headers['ratelimit-policy']).toBeDefined();
    // A colleague has their own budget.
    const admin = await loginAgent(ctx.app, f.admin.email);
    await admin.get(pdf).expect(200);
  });

  it('limits AI re-runs per user', async () => {
    const f = await resultsJob(ctx);
    const c = await addCandidate(ctx, f, {
      firstName: 'Jane',
      lastName: 'Doe',
      scores: { pg: 3, node: 3, comms: 3 },
    });
    const rerun = `/api/v1/applications/${c.application.id}/evaluation/rerun`;
    for (let i = 0; i < 2; i += 1) {
      const res = await f.recruiterAgent.post(rerun);
      expect(res.status).not.toBe(429);
    }
    await f.recruiterAgent.post(rerun).expect(429);
  });

  it('limits live-interview messages per candidate session (IP without one); unauthenticated staff calls are 401 first', async () => {
    for (let i = 0; i < 2; i += 1) {
      const res = await request(ctx.app).post('/api/v1/session/messages').send({});
      expect(res.status).not.toBe(429);
    }
    await request(ctx.app).post('/api/v1/session/messages').send({}).expect(429);
    await request(ctx.app)
      .get('/api/v1/candidates/00000000-0000-4000-8000-000000000000/export')
      .expect(401);
  });
});
