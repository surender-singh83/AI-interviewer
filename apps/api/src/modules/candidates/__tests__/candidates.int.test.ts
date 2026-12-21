import {
  candidateListItemSchema,
  candidateSchema,
  paginatedResponseSchema,
} from '@aiinterviewer/shared';
import { describe, expect, it } from 'vitest';

import { loginAgent } from '../../../test/auth-helpers';
import {
  createApplication,
  createCandidate,
  createJob,
  createOrgWithTeam,
} from '../../../test/factories';
import { setupIntegration } from '../../../test/integration/setup';
import { samplePdf } from '../../../test/sample-pdf';

const ctx = setupIntegration();

const jane = {
  firstName: 'Jane',
  lastName: 'Doe',
  email: 'Jane.Doe@Example.com',
  phone: '+1 555 0100',
};

async function team() {
  const t = await createOrgWithTeam(ctx.prisma);
  return {
    ...t,
    recruiterAgent: await loginAgent(ctx.app, t.recruiter.email),
    viewerAgent: await loginAgent(ctx.app, t.viewer.email),
  };
}

describe('candidate CRUD (S2)', () => {
  it('creates, reads, lists and updates a candidate', async () => {
    const { recruiterAgent } = await team();

    const created = await recruiterAgent.post('/api/v1/candidates').send(jane).expect(201);
    const candidate = candidateSchema.parse(created.body);
    expect(candidate).toMatchObject({
      email: 'jane.doe@example.com',
      phone: '+1 555 0100',
      hasResume: false,
      resume: null,
      applications: [],
    });

    const list = await recruiterAgent.get('/api/v1/candidates?search=doe').expect(200);
    const body = paginatedResponseSchema(candidateListItemSchema).parse(list.body);
    expect(body.data.map((c) => c.id)).toEqual([candidate.id]);

    const updated = await recruiterAgent
      .patch(`/api/v1/candidates/${candidate.id}`)
      .send({ lastName: 'Roe', phone: '' })
      .expect(200);
    expect(updated.body).toMatchObject({ lastName: 'Roe', phone: null, firstName: 'Jane' });
  });

  it('rejects a duplicate email in the same organisation (409) and invalid input (400)', async () => {
    const { recruiterAgent } = await team();
    await recruiterAgent.post('/api/v1/candidates').send(jane).expect(201);

    const dup = await recruiterAgent
      .post('/api/v1/candidates')
      .send({ ...jane, email: 'jane.doe@example.com ' })
      .expect(409);
    expect(dup.body.error.code).toBe('CONFLICT');

    const bad = await recruiterAgent
      .post('/api/v1/candidates')
      .send({ firstName: '', lastName: 'X', email: 'nope', phone: 'call me' })
      .expect(400);
    const paths = bad.body.error.details.map((d: { path: string }) => d.path).sort();
    expect(paths).toEqual(['email', 'firstName', 'phone']);
  });

  it('stores a resume, extracts its text and serves it back', async () => {
    const { recruiterAgent, org } = await team();
    const candidate = await createCandidate(ctx.prisma, { orgId: org.id });

    const res = await recruiterAgent
      .post(`/api/v1/candidates/${candidate.id}/resume`)
      .attach('file', samplePdf(['Jane Doe', 'Five years of TypeScript']), 'cv.pdf')
      .expect(200);
    expect(res.body).toMatchObject({
      hasResume: true,
      resume: { originalName: 'cv.pdf', mimeType: 'application/pdf' },
    });
    expect(res.body.resumeText).toContain('Five years of TypeScript');
    expect(ctx.storage.files.size).toBe(1);

    const file = await recruiterAgent.get(`/api/v1/candidates/${candidate.id}/resume`).expect(200);
    expect(file.headers['content-type']).toBe('application/pdf');

    // Replacing the resume removes the old bytes.
    await recruiterAgent
      .post(`/api/v1/candidates/${candidate.id}/resume`)
      .attach('file', samplePdf(['Updated CV']), 'cv2.pdf')
      .expect(200);
    expect(ctx.storage.files.size).toBe(1);

    await recruiterAgent
      .post(`/api/v1/candidates/${candidate.id}/resume`)
      .attach('file', Buffer.from('just text'), 'cv.pdf')
      .expect(400);
  });
});

describe('erase candidate (S11)', () => {
  it('removes the candidate, applications, invites, consents and resume (rows and bytes)', async () => {
    const { recruiterAgent, org } = await team();
    const job = await createJob(ctx.prisma, { orgId: org.id, status: 'OPEN' });
    const candidate = await createCandidate(ctx.prisma, { orgId: org.id });
    const application = await createApplication(ctx.prisma, {
      orgId: org.id,
      jobId: job.id,
      candidateId: candidate.id,
      status: 'INVITED',
    });
    await ctx.prisma.interviewInvite.create({
      data: {
        applicationId: application.id,
        tokenHash: 'a'.repeat(64),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    await ctx.prisma.consentRecord.create({
      data: { applicationId: application.id, consentVersion: 'v1' },
    });
    await recruiterAgent
      .post(`/api/v1/candidates/${candidate.id}/resume`)
      .attach('file', samplePdf(['Jane Doe']), 'cv.pdf')
      .expect(200);

    await recruiterAgent.delete(`/api/v1/candidates/${candidate.id}`).expect(204);

    expect(await ctx.prisma.candidate.count()).toBe(0);
    expect(await ctx.prisma.application.count()).toBe(0);
    expect(await ctx.prisma.interviewInvite.count()).toBe(0);
    expect(await ctx.prisma.consentRecord.count()).toBe(0);
    expect(await ctx.prisma.fileAsset.count()).toBe(0);
    expect(ctx.storage.files.size).toBe(0);
    // The job itself is untouched.
    expect(await ctx.prisma.job.count()).toBe(1);

    await recruiterAgent.delete(`/api/v1/candidates/${candidate.id}`).expect(404);
  });
});

describe('roles and tenancy', () => {
  it('lets a VIEWER list candidates but not see details or change anything', async () => {
    const { viewerAgent, org } = await team();
    const candidate = await createCandidate(ctx.prisma, { orgId: org.id });

    await viewerAgent.get('/api/v1/candidates').expect(200);
    await viewerAgent.get(`/api/v1/candidates/${candidate.id}`).expect(403);
    await viewerAgent.post('/api/v1/candidates').send(jane).expect(403);
    await viewerAgent
      .patch(`/api/v1/candidates/${candidate.id}`)
      .send({ lastName: 'X' })
      .expect(403);
    await viewerAgent.delete(`/api/v1/candidates/${candidate.id}`).expect(403);
    await viewerAgent.get(`/api/v1/candidates/${candidate.id}/resume`).expect(403);
  });

  it('never exposes or changes another organisation’s candidates', async () => {
    const { recruiterAgent } = await team();
    const other = await createOrgWithTeam(ctx.prisma);
    const theirs = await createCandidate(ctx.prisma, {
      orgId: other.org.id,
      email: 'jane.doe@example.com',
    });

    const list = await recruiterAgent.get('/api/v1/candidates').expect(200);
    expect(list.body.meta.total).toBe(0);
    await recruiterAgent.get(`/api/v1/candidates/${theirs.id}`).expect(404);
    await recruiterAgent
      .patch(`/api/v1/candidates/${theirs.id}`)
      .send({ lastName: 'X' })
      .expect(404);
    await recruiterAgent.delete(`/api/v1/candidates/${theirs.id}`).expect(404);
    await recruiterAgent
      .post(`/api/v1/candidates/${theirs.id}/resume`)
      .attach('file', samplePdf(['x']), 'cv.pdf')
      .expect(404);

    // The same email is fine in a different organisation.
    await recruiterAgent.post('/api/v1/candidates').send(jane).expect(201);
    expect(await ctx.prisma.candidate.count({ where: { orgId: other.org.id } })).toBe(1);
  });
});
