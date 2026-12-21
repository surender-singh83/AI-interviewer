import { inviteSchema, orgUserSchema, paginatedResponseSchema } from '@aiinterviewer/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { cookieValue, loginAgent } from '../../../test/auth-helpers';
import { createOrgWithTeam, createUser } from '../../../test/factories';
import { setupIntegration } from '../../../test/integration/setup';
import { ACCESS_COOKIE } from '../../auth/auth.cookies';

const ctx = setupIntegration();

/** Pulls the raw token out of the invite link in the last email sent. */
function tokenFromLastEmail(): string {
  const text = ctx.mail.at(-1)?.text ?? '';
  const match = /accept-invite\?token=([A-Za-z0-9_%-]+)/.exec(text);
  if (!match?.[1]) throw new Error('No invite link in the last email');
  return decodeURIComponent(match[1]);
}

describe('role-based access (S5)', () => {
  it('returns 401 without a session', async () => {
    await request(ctx.app).get('/api/v1/org/users').expect(401);
  });

  it.each(['recruiter', 'viewer'] as const)('returns 403 for a %s on admin routes', async (who) => {
    const team = await createOrgWithTeam(ctx.prisma);
    const agent = await loginAgent(ctx.app, team[who].email);

    const res = await agent.get('/api/v1/org/users');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    await agent
      .post('/api/v1/org/invites')
      .send({ email: 'x@example.com', role: 'VIEWER' })
      .expect(403);
  });

  it('lets an admin list the team with pagination meta', async () => {
    const team = await createOrgWithTeam(ctx.prisma);
    const agent = await loginAgent(ctx.app, team.admin.email);

    const res = await agent.get('/api/v1/org/users?page=1&pageSize=2').expect(200);

    const body = paginatedResponseSchema(orgUserSchema).parse(res.body);
    expect(body.meta).toEqual({ page: 1, pageSize: 2, total: 3 });
    expect(body.data).toHaveLength(2);
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash/);
  });

  it('applies role changes immediately, without waiting for the access token to expire', async () => {
    const team = await createOrgWithTeam(ctx.prisma);
    const secondAdmin = await createUser(ctx.prisma, { orgId: team.org.id, role: 'ADMIN' });
    const admin = await loginAgent(ctx.app, team.admin.email);
    const demoted = await loginAgent(ctx.app, secondAdmin.email);
    await demoted.get('/api/v1/org/users').expect(200);

    await admin.patch(`/api/v1/org/users/${secondAdmin.id}`).send({ role: 'VIEWER' }).expect(200);

    await demoted.get('/api/v1/org/users').expect(403);
  });
});

describe('tenant isolation (S6)', () => {
  it('never shows or changes another organisation’s users or invites', async () => {
    const a = await createOrgWithTeam(ctx.prisma, 'Org A');
    const b = await createOrgWithTeam(ctx.prisma, 'Org B');
    const adminA = await loginAgent(ctx.app, a.admin.email);
    const adminB = await loginAgent(ctx.app, b.admin.email);
    await adminB
      .post('/api/v1/org/invites')
      .send({ email: 'b.invite@example.com', role: 'VIEWER' })
      .expect(201);
    const inviteB = await ctx.prisma.userInvite.findFirstOrThrow({ where: { orgId: b.org.id } });

    const list = await adminA.get('/api/v1/org/users').expect(200);
    const ids = list.body.data.map((u: { id: string }) => u.id);
    expect(ids).toEqual(expect.arrayContaining([a.admin.id, a.recruiter.id, a.viewer.id]));
    expect(ids).not.toContain(b.recruiter.id);

    const invites = await adminA.get('/api/v1/org/invites').expect(200);
    expect(invites.body.data).toEqual([]);

    // Cross-tenant ids look exactly like ids that do not exist: 404, never 403.
    await adminA
      .patch(`/api/v1/org/users/${b.recruiter.id}`)
      .send({ status: 'DEACTIVATED' })
      .expect(404);
    await adminA.delete(`/api/v1/org/invites/${inviteB.id}`).expect(404);

    const untouched = await ctx.prisma.user.findUniqueOrThrow({ where: { id: b.recruiter.id } });
    expect(untouched.status).toBe('ACTIVE');
    const stillPending = await ctx.prisma.userInvite.findUniqueOrThrow({
      where: { id: inviteB.id },
    });
    expect(stillPending.revokedAt).toBeNull();
  });
});

describe('team invites (S8)', () => {
  it('invites a teammate who accepts, is signed in with the assigned role and can log in later', async () => {
    const team = await createOrgWithTeam(ctx.prisma, 'Acme Corp');
    const admin = await loginAgent(ctx.app, team.admin.email);

    const created = await admin
      .post('/api/v1/org/invites')
      .send({ email: 'New.Hire@Example.com', role: 'RECRUITER' })
      .expect(201);
    expect(inviteSchema.parse(created.body)).toMatchObject({
      email: 'new.hire@example.com',
      role: 'RECRUITER',
      invitedBy: team.admin.name,
    });
    expect(ctx.mail).toHaveLength(1);
    expect(ctx.mail[0]).toMatchObject({ to: 'new.hire@example.com' });
    expect(ctx.mail[0]!.subject).toContain('Acme Corp');

    const pending = await admin.get('/api/v1/org/invites').expect(200);
    expect(pending.body.data).toHaveLength(1);

    const accepted = await request(ctx.app)
      .post('/api/v1/org/invites/accept')
      .send({ token: tokenFromLastEmail(), name: 'New Hire', password: 'brand-new-password' });
    expect(accepted.status).toBe(201);
    expect(accepted.body.user).toMatchObject({ email: 'new.hire@example.com', role: 'RECRUITER' });
    expect(accepted.body.org.id).toBe(team.org.id);
    expect(cookieValue(accepted, ACCESS_COOKIE)).toBeTruthy();

    const later = await loginAgent(ctx.app, 'new.hire@example.com', 'brand-new-password');
    const me = await later.get('/api/v1/auth/me').expect(200);
    expect(me.body.user.role).toBe('RECRUITER');
    await later.get('/api/v1/org/users').expect(403);

    expect((await admin.get('/api/v1/org/invites').expect(200)).body.data).toEqual([]);
  });

  it('invite links work once', async () => {
    const team = await createOrgWithTeam(ctx.prisma);
    const admin = await loginAgent(ctx.app, team.admin.email);
    await admin
      .post('/api/v1/org/invites')
      .send({ email: 'once@example.com', role: 'VIEWER' })
      .expect(201);
    const token = tokenFromLastEmail();
    const body = { token, name: 'Once', password: 'brand-new-password' };

    await request(ctx.app).post('/api/v1/org/invites/accept').send(body).expect(201);
    const again = await request(ctx.app).post('/api/v1/org/invites/accept').send(body);
    expect(again.status).toBe(400);
  });

  it('a revoked, superseded or expired invite cannot be accepted', async () => {
    const team = await createOrgWithTeam(ctx.prisma);
    const admin = await loginAgent(ctx.app, team.admin.email);
    const accept = (token: string) =>
      request(ctx.app)
        .post('/api/v1/org/invites/accept')
        .send({ token, name: 'Someone', password: 'brand-new-password' });

    await admin
      .post('/api/v1/org/invites')
      .send({ email: 'a@example.com', role: 'VIEWER' })
      .expect(201);
    const superseded = tokenFromLastEmail();
    const second = await admin
      .post('/api/v1/org/invites')
      .send({ email: 'a@example.com', role: 'RECRUITER' })
      .expect(201);
    await accept(superseded).expect(400);

    await admin.delete(`/api/v1/org/invites/${second.body.id}`).expect(204);
    await accept(tokenFromLastEmail()).expect(400);

    await admin
      .post('/api/v1/org/invites')
      .send({ email: 'b@example.com', role: 'VIEWER' })
      .expect(201);
    await ctx.prisma.userInvite.updateMany({
      where: { email: 'b@example.com' },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await accept(tokenFromLastEmail()).expect(400);
  });

  it('refuses to invite an email that already has an account', async () => {
    const team = await createOrgWithTeam(ctx.prisma);
    const admin = await loginAgent(ctx.app, team.admin.email);

    const res = await admin
      .post('/api/v1/org/invites')
      .send({ email: team.viewer.email.toUpperCase(), role: 'ADMIN' });
    expect(res.status).toBe(409);
    expect(ctx.mail).toHaveLength(0);
  });
});

describe('user management (S8)', () => {
  it('deactivating a user signs them out everywhere at once', async () => {
    const team = await createOrgWithTeam(ctx.prisma);
    const admin = await loginAgent(ctx.app, team.admin.email);
    const recruiter = await loginAgent(ctx.app, team.recruiter.email);

    const res = await admin
      .patch(`/api/v1/org/users/${team.recruiter.id}`)
      .send({ status: 'DEACTIVATED' })
      .expect(200);
    expect(res.body.status).toBe('DEACTIVATED');

    await recruiter.get('/api/v1/auth/me').expect(401);
    await recruiter.post('/api/v1/auth/refresh').expect(401);
    const live = await ctx.prisma.refreshToken.count({
      where: { userId: team.recruiter.id, revokedAt: null },
    });
    expect(live).toBe(0);
  });

  it('an admin cannot change their own role or status', async () => {
    const team = await createOrgWithTeam(ctx.prisma);
    const admin = await loginAgent(ctx.app, team.admin.email);

    await admin.patch(`/api/v1/org/users/${team.admin.id}`).send({ role: 'VIEWER' }).expect(403);
    await admin
      .patch(`/api/v1/org/users/${team.admin.id}`)
      .send({ status: 'DEACTIVATED' })
      .expect(403);
  });

  it('validates ids and bodies', async () => {
    const team = await createOrgWithTeam(ctx.prisma);
    const admin = await loginAgent(ctx.app, team.admin.email);

    await admin.patch('/api/v1/org/users/not-a-uuid').send({ role: 'VIEWER' }).expect(400);
    await admin.patch(`/api/v1/org/users/${team.viewer.id}`).send({}).expect(400);
    await admin.patch(`/api/v1/org/users/${team.viewer.id}`).send({ role: 'OWNER' }).expect(400);
  });
});
