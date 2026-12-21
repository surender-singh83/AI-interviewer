import {
  applicationSchema,
  createApplicationResponseSchema,
  importCandidatesResponseSchema,
  paginatedResponseSchema,
} from '@aiinterviewer/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { hashToken } from '../../../lib/tokens';
import { loginAgent } from '../../../test/auth-helpers';
import {
  createApplication,
  createCandidate,
  createJob,
  createOrgWithTeam,
  createTemplate,
} from '../../../test/factories';
import { setupIntegration } from '../../../test/integration/setup';

const ctx = setupIntegration();

async function team(jobStatus: 'DRAFT' | 'OPEN' | 'ARCHIVED' = 'OPEN') {
  const t = await createOrgWithTeam(ctx.prisma);
  const job = await createJob(ctx.prisma, { orgId: t.org.id, status: jobStatus });
  await createTemplate(ctx.prisma, { orgId: t.org.id, jobId: job.id });
  return {
    ...t,
    job,
    recruiterAgent: await loginAgent(ctx.app, t.recruiter.email),
    viewerAgent: await loginAgent(ctx.app, t.viewer.email),
  };
}

/** The raw token from the most recent invite email. */
function lastInviteToken(): string {
  const text = ctx.mail.at(-1)?.text ?? '';
  const match = /\/interview\/([A-Za-z0-9_-]+)/.exec(text);
  if (!match) throw new Error('no invite link in the last email');
  return decodeURIComponent(match[1]!);
}

describe('application API (S3)', () => {
  it('adds new and existing candidates to a job and lists the pipeline', async () => {
    const { recruiterAgent, viewerAgent, job, org } = await team();
    const existing = await createCandidate(ctx.prisma, {
      orgId: org.id,
      email: 'john.roe@example.com',
    });

    const created = await recruiterAgent
      .post(`/api/v1/jobs/${job.id}/applications`)
      .send({ candidate: { firstName: 'Jane', lastName: 'Doe', email: 'jane.doe@example.com' } })
      .expect(201);
    expect(createApplicationResponseSchema.parse(created.body)).toMatchObject({
      candidateCreated: true,
      application: { status: 'NEW', invite: null, candidate: { email: 'jane.doe@example.com' } },
    });

    // Same email as an existing candidate → that candidate is reused, details unchanged.
    const reused = await recruiterAgent
      .post(`/api/v1/jobs/${job.id}/applications`)
      .send({ candidate: { firstName: 'Johnny', lastName: 'R', email: 'John.Roe@example.com' } })
      .expect(201);
    expect(reused.body.candidateCreated).toBe(false);
    expect(reused.body.application.candidate).toMatchObject({
      id: existing.id,
      firstName: 'Jane',
    });

    const list = await viewerAgent.get(`/api/v1/jobs/${job.id}/applications`).expect(200);
    const body = paginatedResponseSchema(applicationSchema).parse(list.body);
    expect(body.meta.total).toBe(2);

    const search = await viewerAgent
      .get(`/api/v1/jobs/${job.id}/applications?search=jane.doe`)
      .expect(200);
    expect(search.body.meta.total).toBe(1);
  });

  it('rejects attaching the same candidate twice (409)', async () => {
    const { recruiterAgent, job, org } = await team();
    const candidate = await createCandidate(ctx.prisma, { orgId: org.id });

    await recruiterAgent
      .post(`/api/v1/jobs/${job.id}/applications`)
      .send({ candidateId: candidate.id })
      .expect(201);
    const dup = await recruiterAgent
      .post(`/api/v1/jobs/${job.id}/applications`)
      .send({ candidateId: candidate.id })
      .expect(409);
    expect(dup.body.error.message).toMatch(/already in this job/);

    await recruiterAgent
      .post(`/api/v1/jobs/${job.id}/applications`)
      .send({
        candidateId: candidate.id,
        candidate: { firstName: 'a', lastName: 'b', email: 'c@example.com' },
      })
      .expect(400);
  });

  it('refuses new candidates on archived jobs', async () => {
    const { recruiterAgent, job, org } = await team('ARCHIVED');
    const candidate = await createCandidate(ctx.prisma, { orgId: org.id });
    await recruiterAgent
      .post(`/api/v1/jobs/${job.id}/applications`)
      .send({ candidateId: candidate.id })
      .expect(409);
  });

  it('applies manual status transitions and rejects illegal ones', async () => {
    const { recruiterAgent, job, org } = await team();
    const completed = await createApplication(ctx.prisma, {
      orgId: org.id,
      jobId: job.id,
      status: 'COMPLETED',
    });
    const fresh = await createApplication(ctx.prisma, { orgId: org.id, jobId: job.id });

    const advanced = await recruiterAgent
      .post(`/api/v1/applications/${completed.id}/status`)
      .send({ status: 'ADVANCED' })
      .expect(200);
    expect(advanced.body.status).toBe('ADVANCED');

    const illegal = await recruiterAgent
      .post(`/api/v1/applications/${fresh.id}/status`)
      .send({ status: 'COMPLETED' })
      .expect(409);
    expect(illegal.body.error.details).toMatchObject({ from: 'NEW', allowed: ['REJECTED'] });

    await recruiterAgent
      .post(`/api/v1/applications/${fresh.id}/status`)
      .send({ status: 'REJECTED' })
      .expect(200);
  });
});

describe('interview invites (S5, S6)', () => {
  it('emails a hashed, expiring invite; resend revokes the old link', async () => {
    const { recruiterAgent, job, org } = await team();
    const application = await createApplication(ctx.prisma, { orgId: org.id, jobId: job.id });

    const sent = await recruiterAgent
      .post(`/api/v1/applications/${application.id}/invite`)
      .expect(200);
    expect(sent.body).toMatchObject({ status: 'INVITED', invite: { state: 'ACTIVE' } });
    expect(sent.body.invite.sentAt).not.toBeNull();

    expect(ctx.mail).toHaveLength(1);
    expect(ctx.mail[0]).toMatchObject({ to: expect.stringMatching(/@example\.com$/) });
    expect(ctx.mail[0]!.subject).toContain(job.title);
    const first = lastInviteToken();

    // Only the hash is stored, and expiry is 7 days out.
    const stored = await ctx.prisma.interviewInvite.findFirstOrThrow();
    expect(stored.tokenHash).toBe(hashToken(first));
    expect(stored.tokenHash).not.toContain(first);
    const days = (stored.expiresAt.getTime() - stored.createdAt.getTime()) / 86_400_000;
    expect(days).toBeCloseTo(7, 1);

    await recruiterAgent.post(`/api/v1/applications/${application.id}/invite`).expect(200);
    const second = lastInviteToken();
    expect(second).not.toBe(first);

    const old = await request(ctx.app).get(`/api/v1/public/invites/${first}`).expect(200);
    expect(old.body).toEqual({ state: 'REVOKED' });
    const current = await request(ctx.app).get(`/api/v1/public/invites/${second}`).expect(200);
    expect(current.body.state).toBe('VALID');

    expect(await ctx.prisma.interviewInvite.count({ where: { revokedAt: null } })).toBe(1);
  });

  it('revokes an invite and moves the candidate back to NEW', async () => {
    const { recruiterAgent, job, org } = await team();
    const application = await createApplication(ctx.prisma, { orgId: org.id, jobId: job.id });
    await recruiterAgent.post(`/api/v1/applications/${application.id}/invite`).expect(200);

    const revoked = await recruiterAgent
      .post(`/api/v1/applications/${application.id}/invite/revoke`)
      .expect(200);
    expect(revoked.body).toMatchObject({ status: 'NEW', invite: { state: 'REVOKED' } });

    await recruiterAgent.post(`/api/v1/applications/${application.id}/invite/revoke`).expect(409);
  });

  it('only invites for open jobs and invitable statuses', async () => {
    const { recruiterAgent, org } = await team();
    const draft = await createJob(ctx.prisma, { orgId: org.id, status: 'DRAFT' });
    const onDraft = await createApplication(ctx.prisma, { orgId: org.id, jobId: draft.id });
    await createTemplate(ctx.prisma, { orgId: org.id, jobId: draft.id });
    const open = await createJob(ctx.prisma, { orgId: org.id, status: 'OPEN' });
    await createTemplate(ctx.prisma, { orgId: org.id, jobId: open.id });
    const rejected = await createApplication(ctx.prisma, {
      orgId: org.id,
      jobId: open.id,
      status: 'REJECTED',
    });

    const res = await recruiterAgent.post(`/api/v1/applications/${onDraft.id}/invite`).expect(409);
    expect(res.body.error.message).toMatch(/Open the job/);
    await recruiterAgent.post(`/api/v1/applications/${rejected.id}/invite`).expect(409);
    expect(ctx.mail).toHaveLength(0);
  });

  it('blocks invites until the job has an APPROVED template (F08-S11)', async () => {
    const { recruiterAgent, org } = await team();
    const job = await createJob(ctx.prisma, { orgId: org.id, status: 'OPEN' });
    const application = await createApplication(ctx.prisma, { orgId: org.id, jobId: job.id });
    const invite = () => recruiterAgent.post(`/api/v1/applications/${application.id}/invite`);

    // No template at all.
    const none = await invite().expect(409);
    expect(none.body.error.message).toMatch(/Approve an interview template/);
    expect(none.body.error.details).toEqual({ reason: 'TEMPLATE_NOT_APPROVED' });

    // An APPROVED row owned by another organisation never counts (tenant scope).
    const other = await createOrgWithTeam(ctx.prisma);
    await createTemplate(ctx.prisma, { orgId: other.org.id, jobId: job.id, version: 9 });
    await invite().expect(409);

    // Only non-approved versions (draft, superseded, failed).
    await createTemplate(ctx.prisma, {
      orgId: org.id,
      jobId: job.id,
      version: 1,
      status: 'SUPERSEDED',
    });
    await createTemplate(ctx.prisma, {
      orgId: org.id,
      jobId: job.id,
      version: 2,
      status: 'FAILED',
    });
    await createTemplate(ctx.prisma, { orgId: org.id, jobId: job.id, version: 3, status: 'DRAFT' });
    await invite().expect(409);
    expect(ctx.mail).toHaveLength(0);
    expect(
      await ctx.prisma.interviewInvite.count({ where: { applicationId: application.id } }),
    ).toBe(0);

    // Approving a version unblocks it.
    await ctx.prisma.interviewTemplate.updateMany({
      where: { jobId: job.id, version: 3 },
      data: { status: 'APPROVED', approvedAt: new Date() },
    });
    const sent = await invite().expect(200);
    expect(sent.body).toMatchObject({ status: 'INVITED', invite: { state: 'ACTIVE' } });
  });

  it('marks unused invites past their expiry as EXPIRED', async () => {
    const { recruiterAgent, job, org } = await team();
    const application = await createApplication(ctx.prisma, { orgId: org.id, jobId: job.id });
    await recruiterAgent.post(`/api/v1/applications/${application.id}/invite`).expect(200);
    await ctx.prisma.interviewInvite.updateMany({
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const list = await recruiterAgent.get(`/api/v1/jobs/${job.id}/applications`).expect(200);
    expect(list.body.data[0]).toMatchObject({ status: 'EXPIRED', invite: { state: 'EXPIRED' } });

    // An expired candidate can be invited again.
    const again = await recruiterAgent
      .post(`/api/v1/applications/${application.id}/invite`)
      .expect(200);
    expect(again.body).toMatchObject({ status: 'INVITED', invite: { state: 'ACTIVE' } });
  });
});

describe('CSV import (S4)', () => {
  const csv = [
    'First Name,Last Name,Email,Phone',
    'Jane,Doe,jane.doe@example.com,+1 555 0100',
    '"Roe, Jr.",John,JOHN.ROE@example.com,',
    ',Missing,missing@example.com,',
    'Bad,Email,not-an-email,',
    'Jane,Again,jane.doe@example.com,',
    'Existing,Person,existing@example.com,',
  ].join('\r\n');

  it('previews with per-row errors, then imports valid rows (upsert by email)', async () => {
    const { recruiterAgent, job, org } = await team();
    const existing = await createCandidate(ctx.prisma, {
      orgId: org.id,
      firstName: 'Old',
      email: 'existing@example.com',
    });
    await createApplication(ctx.prisma, {
      orgId: org.id,
      jobId: job.id,
      candidateId: existing.id,
    });

    const preview = await recruiterAgent
      .post(`/api/v1/jobs/${job.id}/candidates/import?dryRun=true`)
      .attach('file', Buffer.from(csv), 'candidates.csv')
      .expect(200);
    const body = importCandidatesResponseSchema.parse(preview.body);
    expect(body.summary).toEqual({
      total: 6,
      valid: 3,
      invalid: 3,
      created: 2,
      updated: 1,
      addedToJob: 2,
    });
    expect(body.rows.map((r) => [r.line, r.outcome])).toEqual([
      [2, 'CREATE'],
      [3, 'CREATE'],
      [4, 'ERROR'],
      [5, 'ERROR'],
      [6, 'ERROR'],
      [7, 'UPDATE'],
    ]);
    expect(body.rows[2]!.errors).toEqual([{ field: 'firstName', message: 'Enter a first name' }]);
    expect(body.rows[4]!.errors[0]!.message).toBe('Same email as line 2');
    expect(body.rows[5]!.alreadyInJob).toBe(true);
    expect(await ctx.prisma.candidate.count()).toBe(1); // dry run wrote nothing

    const done = await recruiterAgent
      .post(`/api/v1/jobs/${job.id}/candidates/import`)
      .attach('file', Buffer.from(csv), 'candidates.csv')
      .expect(200);
    expect(done.body.summary.addedToJob).toBe(2);
    expect(await ctx.prisma.candidate.count()).toBe(3);
    expect(await ctx.prisma.application.count({ where: { jobId: job.id } })).toBe(3);
    const updated = await ctx.prisma.candidate.findUniqueOrThrow({ where: { id: existing.id } });
    expect(updated.firstName).toBe('Existing');
    const quoted = await ctx.prisma.candidate.findFirstOrThrow({
      where: { email: 'john.roe@example.com' },
    });
    expect(quoted.firstName).toBe('Roe, Jr.');

    // Importing again is idempotent.
    const again = await recruiterAgent
      .post(`/api/v1/jobs/${job.id}/candidates/import`)
      .attach('file', Buffer.from(csv), 'candidates.csv')
      .expect(200);
    expect(again.body.summary.addedToJob).toBe(0);
    expect(await ctx.prisma.candidate.count()).toBe(3);
  });

  it('rejects files without the required columns', async () => {
    const { recruiterAgent, job } = await team();
    const res = await recruiterAgent
      .post(`/api/v1/jobs/${job.id}/candidates/import`)
      .attach('file', Buffer.from('name,email\nJane,jane@example.com'), 'c.csv')
      .expect(400);
    expect(res.body.error.message).toMatch(/first name, last name/);
  });
});

describe('roles and tenancy', () => {
  it('lets a VIEWER read the pipeline but not change it', async () => {
    const { viewerAgent, job, org } = await team();
    const application = await createApplication(ctx.prisma, { orgId: org.id, jobId: job.id });
    const candidate = await createCandidate(ctx.prisma, { orgId: org.id });

    await viewerAgent.get(`/api/v1/jobs/${job.id}/applications`).expect(200);
    await viewerAgent
      .post(`/api/v1/jobs/${job.id}/applications`)
      .send({ candidateId: candidate.id })
      .expect(403);
    await viewerAgent
      .post(`/api/v1/jobs/${job.id}/candidates/import`)
      .attach('file', Buffer.from('a'), 'c.csv')
      .expect(403);
    await viewerAgent.post(`/api/v1/applications/${application.id}/invite`).expect(403);
    await viewerAgent.post(`/api/v1/applications/${application.id}/invite/revoke`).expect(403);
    await viewerAgent
      .post(`/api/v1/applications/${application.id}/status`)
      .send({ status: 'REJECTED' })
      .expect(403);
  });

  it('never reaches another organisation’s jobs, candidates or applications', async () => {
    const { recruiterAgent, job } = await team();
    const other = await createOrgWithTeam(ctx.prisma);
    const theirJob = await createJob(ctx.prisma, { orgId: other.org.id, status: 'OPEN' });
    const theirCandidate = await createCandidate(ctx.prisma, { orgId: other.org.id });
    const theirApp = await createApplication(ctx.prisma, {
      orgId: other.org.id,
      jobId: theirJob.id,
      candidateId: theirCandidate.id,
    });

    await recruiterAgent.get(`/api/v1/jobs/${theirJob.id}/applications`).expect(404);
    await recruiterAgent
      .post(`/api/v1/jobs/${job.id}/applications`)
      .send({ candidateId: theirCandidate.id })
      .expect(404);
    await recruiterAgent.post(`/api/v1/applications/${theirApp.id}/invite`).expect(404);
    await recruiterAgent
      .post(`/api/v1/applications/${theirApp.id}/status`)
      .send({ status: 'REJECTED' })
      .expect(404);
    await recruiterAgent
      .post(`/api/v1/jobs/${theirJob.id}/candidates/import`)
      .attach('file', Buffer.from('firstName,lastName,email\na,b,c@example.com'), 'c.csv')
      .expect(404);
    expect(ctx.mail).toHaveLength(0);
  });
});
