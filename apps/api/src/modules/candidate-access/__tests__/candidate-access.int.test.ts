import { CONSENT_VERSION, candidateSessionSchema, publicInviteSchema } from '@aiinterviewer/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { cookieHeader, cookieValue, loginAgent, setCookieLine } from '../../../test/auth-helpers';
import {
  createApplication,
  createJob,
  createOrgWithTeam,
  createTemplate,
  DEFAULT_PASSWORD,
} from '../../../test/factories';
import { setupIntegration } from '../../../test/integration/setup';

const ctx = setupIntegration();

const consent = { consentVersion: CONSENT_VERSION, accepted: true };

/** An open job with one invited candidate; returns the raw token from the invite email. */
async function invited() {
  const t = await createOrgWithTeam(ctx.prisma);
  const job = await createJob(ctx.prisma, { orgId: t.org.id, status: 'OPEN', title: 'QA Lead' });
  await createTemplate(ctx.prisma, { orgId: t.org.id, jobId: job.id });
  const application = await createApplication(ctx.prisma, { orgId: t.org.id, jobId: job.id });
  const recruiterAgent = await loginAgent(ctx.app, t.recruiter.email);
  await recruiterAgent.post(`/api/v1/applications/${application.id}/invite`).expect(200);
  const match = /\/interview\/([A-Za-z0-9_-]+)/.exec(ctx.mail.at(-1)!.text);
  return { ...t, job, application, recruiterAgent, token: match![1]! };
}

describe('public invite validation (S7)', () => {
  it('describes a valid invite and records that it was opened', async () => {
    const { token, org } = await invited();

    const res = await request(ctx.app).get(`/api/v1/public/invites/${token}`).expect(200);
    expect(publicInviteSchema.parse(res.body)).toMatchObject({
      state: 'VALID',
      candidateFirstName: 'Jane',
      jobTitle: 'QA Lead',
      orgName: org.name,
      durationMinutes: 30,
      consentVersion: CONSENT_VERSION,
    });
    expect(res.headers['cache-control']).toBe('no-store');
    const invite = await ctx.prisma.interviewInvite.findFirstOrThrow();
    expect(invite.openedAt).not.toBeNull();
  });

  it('reports unknown, expired and revoked links without details', async () => {
    const { token, application, recruiterAgent } = await invited();

    const unknown = await request(ctx.app)
      .get(`/api/v1/public/invites/${'x'.repeat(43)}`)
      .expect(200);
    expect(unknown.body).toEqual({ state: 'INVALID' });
    await request(ctx.app).get('/api/v1/public/invites/short').expect(400);

    await ctx.prisma.interviewInvite.updateMany({
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const expired = await request(ctx.app).get(`/api/v1/public/invites/${token}`).expect(200);
    expect(expired.body).toEqual({ state: 'EXPIRED' });
    const app = await ctx.prisma.application.findUniqueOrThrow({ where: { id: application.id } });
    expect(app.status).toBe('EXPIRED');

    await recruiterAgent.post(`/api/v1/applications/${application.id}/invite/revoke`).expect(200);
    const revoked = await request(ctx.app).get(`/api/v1/public/invites/${token}`).expect(200);
    expect(revoked.body).toEqual({ state: 'REVOKED' });
  });

  it('treats links for closed jobs as no longer active', async () => {
    const { token, job } = await invited();
    await ctx.prisma.job.update({ where: { id: job.id }, data: { status: 'CLOSED' } });
    const res = await request(ctx.app).get(`/api/v1/public/invites/${token}`).expect(200);
    expect(res.body).toEqual({ state: 'REVOKED' });
  });
});

describe('consent and candidate session (S7)', () => {
  it('records consent once and issues a session cookie scoped to the application', async () => {
    const { token, application } = await invited();
    const agent = request.agent(ctx.app);

    const res = await agent
      .post(`/api/v1/public/invites/${token}/consent`)
      .set('User-Agent', 'vitest-browser')
      .send(consent)
      .expect(201);
    expect(candidateSessionSchema.parse(res.body)).toMatchObject({
      applicationId: application.id,
      jobTitle: 'QA Lead',
    });

    const cookie = setCookieLine(res, 'aii_candidate');
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Path=\/api\/v1\/session/);

    const record = await ctx.prisma.consentRecord.findFirstOrThrow();
    expect(record).toMatchObject({
      applicationId: application.id,
      consentVersion: CONSENT_VERSION,
      userAgent: 'vitest-browser',
    });

    const session = await agent.get('/api/v1/session').expect(200);
    expect(session.body.applicationId).toBe(application.id);

    // The link is single-use.
    const reuse = await request(ctx.app)
      .post(`/api/v1/public/invites/${token}/consent`)
      .send(consent)
      .expect(409);
    expect(reuse.body.error.details).toEqual({ state: 'USED' });
    const view = await request(ctx.app).get(`/api/v1/public/invites/${token}`).expect(200);
    expect(view.body).toEqual({ state: 'USED' });
    expect(await ctx.prisma.consentRecord.count()).toBe(1);
  });

  it('requires accepting the current consent text', async () => {
    const { token } = await invited();
    await request(ctx.app)
      .post(`/api/v1/public/invites/${token}/consent`)
      .send({ consentVersion: CONSENT_VERSION, accepted: false })
      .expect(400);
    await request(ctx.app)
      .post(`/api/v1/public/invites/${token}/consent`)
      .send({ consentVersion: 'old', accepted: true })
      .expect(409);
    expect(await ctx.prisma.consentRecord.count()).toBe(0);
  });

  it('ends the session when the recruiter resends or rejects', async () => {
    const { token, application, recruiterAgent } = await invited();
    const agent = request.agent(ctx.app);
    await agent.post(`/api/v1/public/invites/${token}/consent`).send(consent).expect(201);
    await agent.get('/api/v1/session').expect(200);

    await recruiterAgent.post(`/api/v1/applications/${application.id}/invite`).expect(200);
    await agent.get('/api/v1/session').expect(401);
  });

  it('rejects missing, forged or staff tokens on the session route', async () => {
    const { recruiter } = await invited();
    await request(ctx.app).get('/api/v1/session').expect(401);
    await request(ctx.app)
      .get('/api/v1/session')
      .set('Cookie', 'aii_candidate=not-a-jwt')
      .expect(401);

    // A staff access token has a different audience, so it is not a candidate session.
    const login = await request(ctx.app)
      .post('/api/v1/auth/login')
      .send({ email: recruiter.email, password: DEFAULT_PASSWORD })
      .expect(200);
    const access = cookieValue(login, 'aii_access')!;
    await request(ctx.app)
      .get('/api/v1/session')
      .set('Cookie', cookieHeader('aii_candidate', access))
      .expect(401);
  });
});
