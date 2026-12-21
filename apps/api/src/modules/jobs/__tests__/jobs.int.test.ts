import { jobListItemSchema, jobSchema, paginatedResponseSchema } from '@aiinterviewer/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { loginAgent } from '../../../test/auth-helpers';
import { createJob, createOrgWithTeam } from '../../../test/factories';
import { setupIntegration } from '../../../test/integration/setup';
import { samplePdf } from '../../../test/sample-pdf';

const ctx = setupIntegration();

const newJob = {
  title: 'Senior Backend Engineer',
  department: 'Platform',
  location: '',
  employmentType: 'FULL_TIME',
  seniority: 'SENIOR',
  descriptionText: 'Own our Node.js APIs and data model.',
  skills: [
    { name: 'TypeScript', category: 'TECHNICAL', weight: 5, mustHave: true },
    { name: 'Communication', category: 'BEHAVIORAL', weight: 3 },
  ],
  settings: { durationMinutes: 45 },
};

async function team() {
  const t = await createOrgWithTeam(ctx.prisma);
  return {
    ...t,
    recruiterAgent: await loginAgent(ctx.app, t.recruiter.email),
    viewerAgent: await loginAgent(ctx.app, t.viewer.email),
  };
}

describe('job CRUD (S3)', () => {
  it('creates a draft job with skills and settings, and reads it back', async () => {
    const { recruiterAgent, recruiter } = await team();

    const created = await recruiterAgent.post('/api/v1/jobs').send(newJob).expect(201);
    const job = jobSchema.parse(created.body);
    expect(job).toMatchObject({
      title: 'Senior Backend Engineer',
      location: null,
      status: 'DRAFT',
      createdBy: { id: recruiter.id },
      settings: { durationMinutes: 45, maxQuestions: 8, language: 'en', allowFollowUps: true },
    });
    expect(job.skills.map((s) => [s.name, s.weight, s.mustHave])).toEqual([
      ['TypeScript', 5, true],
      ['Communication', 3, false],
    ]);

    const fetched = await recruiterAgent.get(`/api/v1/jobs/${job.id}`).expect(200);
    expect(fetched.body).toEqual(created.body);
  });

  it('updates fields and settings partially', async () => {
    const { recruiterAgent, org } = await team();
    const job = await createJob(ctx.prisma, { orgId: org.id });

    const res = await recruiterAgent
      .patch(`/api/v1/jobs/${job.id}`)
      .send({ location: 'Remote', settings: { difficulty: 'HARD' } })
      .expect(200);

    expect(res.body).toMatchObject({
      location: 'Remote',
      title: job.title,
      settings: { difficulty: 'HARD', durationMinutes: 30 },
    });
  });

  it('lists jobs with status filter, search and pagination', async () => {
    const { viewerAgent, org } = await team();
    await createJob(ctx.prisma, { orgId: org.id, title: 'Data Analyst', status: 'OPEN' });
    await createJob(ctx.prisma, { orgId: org.id, title: 'Data Engineer', status: 'DRAFT' });
    await createJob(ctx.prisma, { orgId: org.id, title: 'Designer', status: 'OPEN' });

    const open = await viewerAgent.get('/api/v1/jobs?status=OPEN').expect(200);
    const body = paginatedResponseSchema(jobListItemSchema).parse(open.body);
    expect(body.data.map((j) => j.title).sort()).toEqual(['Data Analyst', 'Designer']);
    expect(body.data[0]!.skillCount).toBe(1);

    const search = await viewerAgent.get('/api/v1/jobs?search=data').expect(200);
    expect(search.body.meta.total).toBe(2);

    const page2 = await viewerAgent.get('/api/v1/jobs?page=2&pageSize=2').expect(200);
    expect(page2.body.meta).toEqual({ page: 2, pageSize: 2, total: 3 });
    expect(page2.body.data).toHaveLength(1);

    await viewerAgent.get('/api/v1/jobs?status=PAUSED').expect(400);
  });

  it('validates input with the shared schemas', async () => {
    const { recruiterAgent } = await team();

    const res = await recruiterAgent.post('/api/v1/jobs').send({
      ...newJob,
      title: '',
      seniority: 'CTO',
      skills: [{ name: 'Go', category: 'TECHNICAL', weight: 9 }],
    });

    expect(res.status).toBe(400);
    const paths = res.body.error.details.map((d: { path: string }) => d.path).sort();
    expect(paths).toEqual(['seniority', 'skills.0.weight', 'title']);
  });
});

describe('roles and tenancy', () => {
  it('lets a VIEWER read but not modify jobs', async () => {
    const { viewerAgent, org } = await team();
    const job = await createJob(ctx.prisma, { orgId: org.id });

    await viewerAgent.get('/api/v1/jobs').expect(200);
    await viewerAgent.get(`/api/v1/jobs/${job.id}`).expect(200);
    await viewerAgent.post('/api/v1/jobs').send(newJob).expect(403);
    await viewerAgent.patch(`/api/v1/jobs/${job.id}`).send({ title: 'Nope' }).expect(403);
    await viewerAgent.post(`/api/v1/jobs/${job.id}/status`).send({ status: 'OPEN' }).expect(403);
    await viewerAgent.put(`/api/v1/jobs/${job.id}/skills`).send({ skills: [] }).expect(403);
    await viewerAgent
      .post(`/api/v1/jobs/${job.id}/jd-upload`)
      .attach('file', samplePdf(['x']), 'jd.pdf')
      .expect(403);
  });

  it('requires a session', async () => {
    await request(ctx.app).get('/api/v1/jobs').expect(401);
  });

  it('never exposes or changes another organisation’s jobs', async () => {
    const a = await team();
    const b = await createOrgWithTeam(ctx.prisma);
    const jobB = await createJob(ctx.prisma, { orgId: b.org.id, title: 'Secret role' });

    const list = await a.recruiterAgent.get('/api/v1/jobs').expect(200);
    expect(list.body.data).toEqual([]);
    await a.recruiterAgent.get(`/api/v1/jobs/${jobB.id}`).expect(404);
    await a.recruiterAgent.patch(`/api/v1/jobs/${jobB.id}`).send({ title: 'Hijacked' }).expect(404);
    await a.recruiterAgent
      .post(`/api/v1/jobs/${jobB.id}/status`)
      .send({ status: 'OPEN' })
      .expect(404);
    await a.recruiterAgent.put(`/api/v1/jobs/${jobB.id}/skills`).send({ skills: [] }).expect(404);
    await a.recruiterAgent.get(`/api/v1/jobs/${jobB.id}/jd-file`).expect(404);

    const untouched = await ctx.prisma.job.findUniqueOrThrow({
      where: { id: jobB.id },
      include: { skills: true },
    });
    expect(untouched).toMatchObject({ title: 'Secret role', status: 'DRAFT' });
    expect(untouched.skills).toHaveLength(1);
  });
});

describe('lifecycle (S3)', () => {
  it('walks DRAFT → OPEN → CLOSED → ARCHIVED → CLOSED → OPEN', async () => {
    const { recruiterAgent, org } = await team();
    const job = await createJob(ctx.prisma, { orgId: org.id });
    const move = (status: string) =>
      recruiterAgent.post(`/api/v1/jobs/${job.id}/status`).send({ status });

    for (const status of ['OPEN', 'CLOSED', 'ARCHIVED', 'CLOSED', 'OPEN']) {
      const res = await move(status);
      expect(res.status).toBe(200);
      expect(res.body.status).toBe(status);
    }
  });

  it('rejects an illegal transition with 409 and the allowed moves', async () => {
    const { recruiterAgent, org } = await team();
    const job = await createJob(ctx.prisma, { orgId: org.id, status: 'DRAFT' });

    const res = await recruiterAgent
      .post(`/api/v1/jobs/${job.id}/status`)
      .send({ status: 'CLOSED' });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: 'CONFLICT',
      details: { from: 'DRAFT', to: 'CLOSED', allowed: ['OPEN', 'ARCHIVED'] },
    });
  });

  it('will not open a job without a description and skills', async () => {
    const { recruiterAgent, org } = await team();
    const job = await createJob(ctx.prisma, { orgId: org.id, descriptionText: '', skills: [] });

    const res = await recruiterAgent.post(`/api/v1/jobs/${job.id}/status`).send({ status: 'OPEN' });

    expect(res.status).toBe(409);
    expect(res.body.error.details.blockers).toEqual([
      'Add a job description',
      'Add at least one skill',
    ]);
  });

  it('makes archived jobs read-only', async () => {
    const { recruiterAgent, org } = await team();
    const job = await createJob(ctx.prisma, { orgId: org.id, status: 'ARCHIVED' });

    await recruiterAgent.patch(`/api/v1/jobs/${job.id}`).send({ title: 'Edit' }).expect(409);
    await recruiterAgent
      .put(`/api/v1/jobs/${job.id}/skills`)
      .send({ skills: [{ name: 'Go', category: 'TECHNICAL', weight: 2 }] })
      .expect(409);
  });
});

describe('skills (S4)', () => {
  it('replaces the whole list in order', async () => {
    const { recruiterAgent, org } = await team();
    const job = await createJob(ctx.prisma, {
      orgId: org.id,
      skills: [{ name: 'PHP' }, { name: 'jQuery' }],
    });

    const res = await recruiterAgent
      .put(`/api/v1/jobs/${job.id}/skills`)
      .send({
        skills: [
          { name: 'Kubernetes', category: 'TECHNICAL', weight: 4 },
          { name: 'Fintech', category: 'DOMAIN', weight: 2, mustHave: true },
        ],
      })
      .expect(200);

    expect(res.body.skills.map((s: { name: string }) => s.name)).toEqual(['Kubernetes', 'Fintech']);
    expect(await ctx.prisma.jobSkill.count({ where: { jobId: job.id } })).toBe(2);
  });

  it('is atomic: an invalid list changes nothing', async () => {
    const { recruiterAgent, org } = await team();
    const job = await createJob(ctx.prisma, { orgId: org.id, skills: [{ name: 'Go' }] });

    const res = await recruiterAgent.put(`/api/v1/jobs/${job.id}/skills`).send({
      skills: [
        { name: 'Rust', category: 'TECHNICAL', weight: 3 },
        { name: 'rust', category: 'TECHNICAL', weight: 3 },
      ],
    });

    expect(res.status).toBe(400);
    expect(res.body.error.details[0]).toMatchObject({ path: 'skills.1.name' });
    const skills = await ctx.prisma.jobSkill.findMany({ where: { jobId: job.id } });
    expect(skills.map((s) => s.name)).toEqual(['Go']);
  });

  it('keeps at least one skill on an open job', async () => {
    const { recruiterAgent, org } = await team();
    const job = await createJob(ctx.prisma, { orgId: org.id, status: 'OPEN' });

    await recruiterAgent.put(`/api/v1/jobs/${job.id}/skills`).send({ skills: [] }).expect(409);
  });
});

describe('job description upload (S5/S6)', () => {
  it('stores a PDF, replaces the description with its text and serves it back', async () => {
    const { recruiterAgent, viewerAgent, org } = await team();
    const job = await createJob(ctx.prisma, { orgId: org.id, descriptionText: 'old text' });
    const pdf = samplePdf(['Staff Engineer', 'You will design distributed systems.']);

    const res = await recruiterAgent
      .post(`/api/v1/jobs/${job.id}/jd-upload`)
      .attach('file', pdf, { filename: 'Staff Engineer JD.pdf', contentType: 'application/pdf' })
      .expect(200);

    expect(res.body.descriptionText).toBe('Staff Engineer\nYou will design distributed systems.');
    expect(res.body.jdFile).toMatchObject({
      originalName: 'Staff Engineer JD.pdf',
      mimeType: 'application/pdf',
      sizeBytes: pdf.length,
    });
    const asset = await ctx.prisma.fileAsset.findFirstOrThrow({ where: { orgId: org.id } });
    expect(asset.storageKey).toMatch(new RegExp(`^${org.id}/job-descriptions/[0-9a-f-]+\\.pdf$`));
    expect(asset.extractedText).toBe(res.body.descriptionText);

    const download = await viewerAgent
      .get(`/api/v1/jobs/${job.id}/jd-file`)
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(download.headers['content-type']).toBe('application/pdf');
    expect(download.headers['content-disposition']).toContain('attachment;');
    expect(Buffer.compare(download.body as Buffer, pdf)).toBe(0);
  });

  it('replacing the file removes the previous one', async () => {
    const { recruiterAgent, org } = await team();
    const job = await createJob(ctx.prisma, { orgId: org.id });
    const upload = (line: string) =>
      recruiterAgent
        .post(`/api/v1/jobs/${job.id}/jd-upload`)
        .attach('file', samplePdf([line]), 'jd.pdf')
        .expect(200);

    await upload('First version');
    const second = await upload('Second version');

    expect(second.body.descriptionText).toBe('Second version');
    expect(await ctx.prisma.fileAsset.count({ where: { orgId: org.id } })).toBe(1);
  });

  it('rejects files that are not really PDF/DOCX, whatever their name says', async () => {
    const { recruiterAgent, org } = await team();
    const job = await createJob(ctx.prisma, { orgId: org.id });

    const res = await recruiterAgent
      .post(`/api/v1/jobs/${job.id}/jd-upload`)
      .attach('file', Buffer.from('MZ\u0090 not a pdf'), {
        filename: 'jd.pdf',
        contentType: 'application/pdf',
      });

    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/PDF or Word/);
    expect(await ctx.prisma.fileAsset.count()).toBe(0);
  });

  it('rejects files over 5 MB and requests without a file', async () => {
    const { recruiterAgent, org } = await team();
    const job = await createJob(ctx.prisma, { orgId: org.id });

    const big = Buffer.concat([samplePdf(['big']), Buffer.alloc(5 * 1024 * 1024)]);
    const tooBig = await recruiterAgent
      .post(`/api/v1/jobs/${job.id}/jd-upload`)
      .attach('file', big, 'big.pdf');
    expect(tooBig.status).toBe(413);

    await recruiterAgent.post(`/api/v1/jobs/${job.id}/jd-upload`).expect(400);
  });
});
