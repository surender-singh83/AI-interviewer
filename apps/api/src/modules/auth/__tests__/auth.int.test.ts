import { sessionResponseSchema } from '@aiinterviewer/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { signAccessToken } from '../../../lib/jwt';
import { hashToken } from '../../../lib/tokens';
import { cookieHeader, cookieValue, loginAgent, setCookieLine } from '../../../test/auth-helpers';
import { createOrg, createUser, DEFAULT_PASSWORD } from '../../../test/factories';
import { setupIntegration } from '../../../test/integration/setup';
import { ACCESS_COOKIE, REFRESH_COOKIE, SESSION_HINT_COOKIE } from '../auth.cookies';

const ctx = setupIntegration();

const signup = {
  orgName: 'Acme Corp',
  name: 'Jane Doe',
  email: 'Jane.Doe@Example.com',
  password: 'a-long-password',
};

describe('POST /api/v1/auth/signup (S3)', () => {
  it('creates the organisation and an ADMIN, and signs them in', async () => {
    const agent = request.agent(ctx.app);
    const res = await agent.post('/api/v1/auth/signup').send(signup);

    expect(res.status).toBe(201);
    const body = sessionResponseSchema.parse(res.body);
    expect(body.user).toMatchObject({
      email: 'jane.doe@example.com',
      role: 'ADMIN',
      status: 'ACTIVE',
    });
    expect(body.org.name).toBe('Acme Corp');
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|argon2/);

    const me = await agent.get('/api/v1/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.user.id).toBe(body.user.id);
  });

  it('sets httpOnly, SameSite=Lax cookies, with the refresh token limited to the auth path', async () => {
    const res = await request(ctx.app).post('/api/v1/auth/signup').send(signup);

    for (const name of [ACCESS_COOKIE, REFRESH_COOKIE, SESSION_HINT_COOKIE]) {
      expect(setCookieLine(res, name)).toMatch(/HttpOnly/);
      expect(setCookieLine(res, name)).toMatch(/SameSite=Lax/);
    }
    expect(setCookieLine(res, REFRESH_COOKIE)).toMatch(/Path=\/api\/v1\/auth/);
    expect(setCookieLine(res, ACCESS_COOKIE)).toMatch(/Path=\/;/);
  });

  it('stores only a hash of the refresh token', async () => {
    const res = await request(ctx.app).post('/api/v1/auth/signup').send(signup);
    const raw = cookieValue(res, REFRESH_COOKIE)!;

    const rows = await ctx.prisma.refreshToken.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tokenHash).toBe(hashToken(raw));
    expect(rows[0]!.tokenHash).not.toBe(raw);
  });

  it('rejects an email that is already registered (any case)', async () => {
    await request(ctx.app).post('/api/v1/auth/signup').send(signup).expect(201);
    const res = await request(ctx.app)
      .post('/api/v1/auth/signup')
      .send({ ...signup, email: 'JANE.DOE@example.com', orgName: 'Other' });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });

  it('validates the body with the shared schema', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/auth/signup')
      .send({ ...signup, password: 'short', email: 'nope' });

    expect(res.status).toBe(400);
    const paths = res.body.error.details.map((d: { path: string }) => d.path).sort();
    expect(paths).toEqual(['email', 'password']);
  });
});

describe('POST /api/v1/auth/login (S3)', () => {
  it('signs in with the right password and records the login time', async () => {
    const org = await createOrg(ctx.prisma);
    const user = await createUser(ctx.prisma, { orgId: org.id, email: 'jane.doe@example.com' });

    const agent = await loginAgent(ctx.app, 'JANE.DOE@example.com');
    const me = await agent.get('/api/v1/auth/me').expect(200);

    expect(me.body.user).toMatchObject({ id: user.id, role: 'RECRUITER' });
    expect(me.body.org).toEqual({ id: org.id, name: org.name });
    expect(me.body.user.lastLoginAt).not.toBeNull();
  });

  it('gives the same generic 401 for a wrong password, an unknown email and a deactivated user', async () => {
    const org = await createOrg(ctx.prisma);
    await createUser(ctx.prisma, { orgId: org.id, email: 'jane.doe@example.com' });
    await createUser(ctx.prisma, {
      orgId: org.id,
      email: 'gone@example.com',
      status: 'DEACTIVATED',
    });

    const attempts = [
      { email: 'jane.doe@example.com', password: 'wrong-password' },
      { email: 'nobody@example.com', password: DEFAULT_PASSWORD },
      { email: 'gone@example.com', password: DEFAULT_PASSWORD },
    ];
    for (const body of attempts) {
      const res = await request(ctx.app).post('/api/v1/auth/login').send(body);
      expect(res.status).toBe(401);
      expect(res.body.error).toMatchObject({
        code: 'UNAUTHORIZED',
        message: 'Invalid email or password',
      });
      expect(setCookieLine(res, ACCESS_COOKIE)).toBeUndefined();
    }
  });
});

describe('GET /api/v1/auth/me (S3)', () => {
  it('requires a session', async () => {
    const res = await request(ctx.app).get('/api/v1/auth/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('rejects a forged or tampered access token', async () => {
    const org = await createOrg(ctx.prisma);
    const user = await createUser(ctx.prisma, { orgId: org.id });
    const forged = await signAccessToken(
      { userId: user.id, orgId: org.id, role: 'ADMIN' },
      'some-other-secret-that-is-long-enough',
      60,
    );

    const res = await request(ctx.app)
      .get('/api/v1/auth/me')
      .set('Cookie', cookieHeader(ACCESS_COOKIE, forged));
    expect(res.status).toBe(401);
  });

  it('stops accepting an access token as soon as the user is deactivated', async () => {
    const org = await createOrg(ctx.prisma);
    const user = await createUser(ctx.prisma, { orgId: org.id, email: 'jane.doe@example.com' });
    const agent = await loginAgent(ctx.app, 'jane.doe@example.com');

    await ctx.prisma.user.update({ where: { id: user.id }, data: { status: 'DEACTIVATED' } });

    await agent.get('/api/v1/auth/me').expect(401);
  });
});

describe('POST /api/v1/auth/refresh and /logout (S4)', () => {
  async function signedIn() {
    const res = await request(ctx.app).post('/api/v1/auth/signup').send(signup).expect(201);
    return { refresh: cookieValue(res, REFRESH_COOKIE)!, access: cookieValue(res, ACCESS_COOKIE)! };
  }

  function refreshWith(token: string) {
    return request(ctx.app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookieHeader(REFRESH_COOKIE, token));
  }

  it('rotates the refresh token and issues a new access token', async () => {
    const first = await signedIn();

    const res = await refreshWith(first.refresh);

    expect(res.status).toBe(204);
    const next = cookieValue(res, REFRESH_COOKIE)!;
    expect(next).toBeTruthy();
    expect(next).not.toBe(first.refresh);
    await request(ctx.app)
      .get('/api/v1/auth/me')
      .set('Cookie', cookieHeader(ACCESS_COOKIE, cookieValue(res, ACCESS_COOKIE)!))
      .expect(200);

    const old = await ctx.prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(first.refresh) },
    });
    expect(old?.revokedAt).not.toBeNull();
  });

  it('revokes the whole token family when a rotated token is reused', async () => {
    const first = await signedIn();
    const rotated = cookieValue(await refreshWith(first.refresh).expect(204), REFRESH_COOKIE)!;
    // Move the rotation outside the concurrent-tabs grace window.
    await ctx.prisma.refreshToken.update({
      where: { tokenHash: hashToken(first.refresh) },
      data: { revokedAt: new Date(Date.now() - 60_000) },
    });

    await refreshWith(first.refresh).expect(401); // attacker replays the stolen old token

    await refreshWith(rotated).expect(401); // ...and the legitimate newer token is dead too
    const active = await ctx.prisma.refreshToken.count({ where: { revokedAt: null } });
    expect(active).toBe(0);
  });

  it('treats an immediate replay (two tabs refreshing at once) as a race, not theft', async () => {
    const first = await signedIn();
    const rotated = cookieValue(await refreshWith(first.refresh).expect(204), REFRESH_COOKIE)!;

    await refreshWith(first.refresh).expect(401);

    await refreshWith(rotated).expect(204);
  });

  it('rejects an expired or unknown refresh token', async () => {
    const first = await signedIn();
    await ctx.prisma.refreshToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });

    await refreshWith(first.refresh).expect(401);
    await refreshWith('not-a-real-token').expect(401);
    await request(ctx.app).post('/api/v1/auth/refresh').expect(401);
  });

  it('logout revokes the session and clears all cookies', async () => {
    const first = await signedIn();

    const res = await request(ctx.app)
      .post('/api/v1/auth/logout')
      .set('Cookie', cookieHeader(REFRESH_COOKIE, first.refresh));

    expect(res.status).toBe(204);
    for (const name of [ACCESS_COOKIE, REFRESH_COOKIE, SESSION_HINT_COOKIE]) {
      expect(cookieValue(res, name)).toBe('');
    }
    await refreshWith(first.refresh).expect(401);
  });

  it('logout without a session still succeeds', async () => {
    await request(ctx.app).post('/api/v1/auth/logout').expect(204);
  });
});
