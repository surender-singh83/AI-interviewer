import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import { UnauthorizedError } from '../../lib/errors';
import { createMiddlewareTestApp } from '../../test/helpers';
import { createAuthMiddleware, getAuth } from '../auth';

const user = { id: 'u1', orgId: 'org-1', role: 'VIEWER' as const };

function appWith(authenticate: () => Promise<typeof user>) {
  const { requireAuth, requireRole } = createAuthMiddleware({ authenticate: vi.fn(authenticate) });
  return createMiddlewareTestApp((app) => {
    app.get('/any', requireAuth, (req, res) => res.json(getAuth(req)));
    app.get('/admin', requireAuth, requireRole('ADMIN'), (_req, res) => res.json({ ok: true }));
    app.get('/staff', requireAuth, requireRole('ADMIN', 'VIEWER'), (_req, res) =>
      res.json({ ok: true }),
    );
  });
}

describe('requireAuth / requireRole (S5)', () => {
  it('exposes the user and their tenant scope', async () => {
    const res = await request(appWith(async () => user)).get('/any');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ user, scope: { orgId: 'org-1' } });
  });

  it('turns an authentication failure into a standard 401', async () => {
    const res = await request(
      appWith(async () => {
        throw new UnauthorizedError();
      }),
    ).get('/any');
    expect(res.status).toBe(401);
    expect(res.body.error).toMatchObject({ code: 'UNAUTHORIZED', requestId: expect.any(String) });
  });

  it('returns 403 when the role is not allowed and passes when it is', async () => {
    const app = appWith(async () => user);
    const denied = await request(app).get('/admin');
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('FORBIDDEN');
    await request(app).get('/staff').expect(200);
  });

  it('getAuth refuses requests that did not pass requireAuth', () => {
    expect(() => getAuth({})).toThrow(UnauthorizedError);
  });
});
