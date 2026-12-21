import { orgDataSettingsSchema, scoreDistributionSchema } from '@aiinterviewer/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { loginAgent } from '../../../test/auth-helpers';
import { createOrgWithTeam } from '../../../test/factories';
import { setupIntegration } from '../../../test/integration/setup';
import { addCandidate, resultsJob } from '../../../test/report-helpers';

// F12 — retention setting and purge (S8), candidate data export, score distribution (S12).

const ctx = setupIntegration();
const DAY = 86_400_000;

describe('org data settings', () => {
  it('admins read and change the retention period; others cannot', async () => {
    const f = await resultsJob(ctx);
    const admin = await loginAgent(ctx.app, f.admin.email);
    const res = await admin.get('/api/v1/org/settings').expect(200);
    expect(orgDataSettingsSchema.parse(res.body)).toEqual({ retentionDays: 365 });
    await admin
      .patch('/api/v1/org/settings')
      .send({ retentionDays: 90 })
      .expect(200, { retentionDays: 90 });
    expect(
      (await ctx.prisma.organization.findUniqueOrThrow({ where: { id: f.org.id } })).retentionDays,
    ).toBe(90);
    await admin.patch('/api/v1/org/settings').send({ retentionDays: 7 }).expect(400);
    await admin.patch('/api/v1/org/settings').send({ retentionDays: 90, extra: 1 }).expect(400);
    await f.recruiterAgent.get('/api/v1/org/settings').expect(403);
    await f.recruiterAgent.patch('/api/v1/org/settings').send({ retentionDays: 90 }).expect(403);
    await request(ctx.app).get('/api/v1/org/settings').expect(401);
    const log = await ctx.prisma.auditLog.findFirstOrThrow({ where: { orgId: f.org.id } });
    expect(log).toMatchObject({
      action: 'ORG_SETTINGS_UPDATED',
      resourceId: f.org.id,
      metadata: { retentionDays: 90 },
    });
  });
});

describe('GET /candidates/:id/export', () => {
  it('returns everything held about the candidate, as a download', async () => {
    const f = await resultsJob(ctx);
    const c = await addCandidate(ctx, f, {
      firstName: 'Jane',
      lastName: 'Doe',
      email: 'jane.doe@example.com',
      scores: { pg: 4, node: 3, comms: 4 },
    });
    const res = await f.recruiterAgent
      .get(`/api/v1/candidates/${c.candidate.id}/export`)
      .expect(200);
    expect(res.headers['content-disposition']).toContain('attachment');
    expect(res.headers['cache-control']).toBe('private, no-store');
    const { candidate } = res.body;
    expect(candidate).toMatchObject({ firstName: 'Jane', email: 'jane.doe@example.com' });
    expect(candidate.applications).toHaveLength(1);
    expect(candidate.applications[0].job.title).toBe('Platform Engineer');
    expect(candidate.applications[0].sessions[0].messages.length).toBeGreaterThan(0);
    expect(candidate.applications[0].evaluations[0].skillScores).toHaveLength(3);
    // Internal details are not part of the candidate's data.
    expect(JSON.stringify(res.body)).not.toContain('internal-model-id-should-not-leak');
  });

  it('is for ADMIN and RECRUITER, within the organisation', async () => {
    const f = await resultsJob(ctx);
    const c = await addCandidate(ctx, f, { firstName: 'Jane', lastName: 'Doe' });
    await f.viewerAgent.get(`/api/v1/candidates/${c.candidate.id}/export`).expect(403);
    const other = await createOrgWithTeam(ctx.prisma);
    const otherRecruiter = await loginAgent(ctx.app, other.recruiter.email);
    await otherRecruiter.get(`/api/v1/candidates/${c.candidate.id}/export`).expect(404);
    await f.recruiterAgent.get('/api/v1/candidates/not-a-uuid/export').expect(400);
  });
});

describe('GET /insights/score-distribution (S12)', () => {
  it('summarises the current scores per month and skill, admin only', async () => {
    const f = await resultsJob(ctx);
    const admin = await loginAgent(ctx.app, f.admin.email);
    await addCandidate(ctx, f, {
      firstName: 'Ann',
      lastName: 'Lee',
      scores: { pg: 5, node: 4, comms: 4 },
    });
    await addCandidate(ctx, f, {
      firstName: 'Bo',
      lastName: 'Kim',
      scores: { pg: 2, node: 2, comms: 3 },
    });
    await addCandidate(ctx, f, {
      firstName: 'Cy',
      lastName: 'Ng',
      scores: { pg: null, node: null, comms: null },
    });

    const res = await admin
      .get(`/api/v1/insights/score-distribution?jobId=${f.job.id}&months=3`)
      .expect(200);
    const body = scoreDistributionSchema.parse(res.body);
    expect(body.job).toEqual({ id: f.job.id, title: 'Platform Engineer' });
    expect(body.months).toHaveLength(3);
    const current = body.months[2]!;
    expect(current.evaluated).toBe(3);
    expect(current.insufficientData).toBe(1);
    expect(current.buckets['4-5'] + current.buckets['3-4']).toBe(1);
    expect(current.buckets['2-3'] + current.buckets['1-2']).toBe(1);
    expect(body.skills.map((s) => s.name)).toEqual(['Communication', 'Node.js', 'PostgreSQL']);
    expect(body.skills.find((s) => s.name === 'PostgreSQL')).toMatchObject({
      scored: 2,
      meanScore: 3.5,
      insufficientData: 1,
    });
    // No candidate fields in the report.
    expect(JSON.stringify(body)).not.toMatch(/Ann|Lee|example\.com/);

    await f.recruiterAgent.get('/api/v1/insights/score-distribution').expect(403);
    await admin.get('/api/v1/insights/score-distribution?months=99').expect(400);
    const other = await createOrgWithTeam(ctx.prisma);
    const otherAdmin = await loginAgent(ctx.app, other.admin.email);
    await otherAdmin.get(`/api/v1/insights/score-distribution?jobId=${f.job.id}`).expect(404);
    const empty = await otherAdmin.get('/api/v1/insights/score-distribution').expect(200);
    expect(empty.body.months.every((m: { evaluated: number }) => m.evaluated === 0)).toBe(true);
  });
});

describe('retention purge (S8)', () => {
  async function age(candidateId: string, daysAgo: number) {
    const at = new Date(Date.now() - daysAgo * DAY);
    await ctx.prisma.candidate.update({ where: { id: candidateId }, data: { updatedAt: at } });
    const apps = await ctx.prisma.application.findMany({ where: { candidateId } });
    for (const a of apps) {
      await ctx.prisma.application.update({ where: { id: a.id }, data: { updatedAt: at } });
      await ctx.prisma.interviewSession.updateMany({
        where: { applicationId: a.id },
        data: { lastActivityAt: at, updatedAt: at },
      });
    }
  }

  it('erases candidates idle past the retention period (with their interviews) and audits it', async () => {
    const f = await resultsJob(ctx);
    await ctx.prisma.organization.update({ where: { id: f.org.id }, data: { retentionDays: 30 } });
    const old = await addCandidate(ctx, f, {
      firstName: 'Old',
      lastName: 'One',
      scores: { pg: 3, node: 3, comms: 3 },
    });
    const recent = await addCandidate(ctx, f, { firstName: 'New', lastName: 'One' });
    const live = await addCandidate(ctx, f, {
      firstName: 'Live',
      lastName: 'One',
      status: 'IN_PROGRESS',
      sessionStatus: 'ACTIVE',
    });
    const noted = await addCandidate(ctx, f, { firstName: 'Noted', lastName: 'One' });
    await age(old.candidate.id, 40);
    await age(recent.candidate.id, 10);
    await age(live.candidate.id, 40);
    await age(noted.candidate.id, 40);
    await ctx.prisma.reviewNote.create({
      data: {
        orgId: f.org.id,
        applicationId: noted.application.id,
        authorId: f.recruiter.id,
        body: 'Revisit',
      },
    });
    // Another organisation keeps the default 365 days: its 40-day-old candidate stays.
    const g = await resultsJob(ctx, 'Other job');
    const elsewhere = await addCandidate(ctx, g, { firstName: 'Else', lastName: 'Where' });
    await age(elsewhere.candidate.id, 40);

    const result = await ctx.runRetentionPurge();
    expect(result).toMatchObject({ erased: 1, failed: 0 });
    const left = await ctx.prisma.candidate.findMany({ select: { id: true } });
    expect(left.map((c) => c.id).sort()).toEqual(
      [recent.candidate.id, live.candidate.id, noted.candidate.id, elsewhere.candidate.id].sort(),
    );
    expect(
      await ctx.prisma.interviewSession.count({ where: { applicationId: old.application.id } }),
    ).toBe(0);
    expect(
      await ctx.prisma.evaluation.count({ where: { applicationId: old.application.id } }),
    ).toBe(0);
    const log = await ctx.prisma.auditLog.findFirstOrThrow({
      where: { action: 'CANDIDATE_PURGED' },
    });
    expect(log).toMatchObject({
      orgId: f.org.id,
      actorType: 'SYSTEM',
      actorId: null,
      resourceId: old.candidate.id,
      metadata: { retentionDays: 30 },
    });

    // Running again finds nothing new.
    expect(await ctx.runRetentionPurge()).toMatchObject({ erased: 0 });
  });

  it('erases score overrides and decisions with the candidate (audit rows stay)', async () => {
    const f = await resultsJob(ctx);
    await ctx.prisma.organization.update({ where: { id: f.org.id }, data: { retentionDays: 30 } });
    const c = await addCandidate(ctx, f, {
      firstName: 'Old',
      lastName: 'Two',
      scores: { pg: 3, node: 3, comms: 3 },
    });
    const evaluation = await f.recruiterAgent
      .get(`/api/v1/applications/${c.application.id}/evaluation`)
      .expect(200);
    await f.recruiterAgent
      .post(`/api/v1/skill-scores/${evaluation.body.skillScores[0].id}/override`)
      .send({ score: 4, reason: 'Stronger than the AI judged here.' })
      .expect(200);
    await f.recruiterAgent
      .post(`/api/v1/applications/${c.application.id}/decision`)
      .send({ decision: 'HOLD' })
      .expect(201);
    await ctx.prisma.applicationDecision.updateMany({
      data: { createdAt: new Date(Date.now() - 40 * DAY) },
    });
    await age(c.candidate.id, 40);

    expect(await ctx.runRetentionPurge()).toMatchObject({ erased: 1, failed: 0 });
    expect(await ctx.prisma.scoreOverride.count()).toBe(0);
    expect(await ctx.prisma.applicationDecision.count()).toBe(0);
    expect(await ctx.prisma.auditLog.count({ where: { orgId: f.org.id } })).toBeGreaterThan(0);
  });
});
