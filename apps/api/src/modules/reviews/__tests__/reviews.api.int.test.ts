import { recordDecisionResponseSchema, reviewNoteListSchema } from '@aiinterviewer/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { loginAgent } from '../../../test/auth-helpers';
import { createOrgWithTeam } from '../../../test/factories';
import { setupIntegration } from '../../../test/integration/setup';
import { addCandidate, resultsJob } from '../../../test/report-helpers';

// F11-S5 — hiring decisions (they move the pipeline) and review notes.

const ctx = setupIntegration();
const decision = (id: string) => `/api/v1/applications/${id}/decision`;
const notes = (id: string) => `/api/v1/applications/${id}/notes`;

async function interviewed(status: 'COMPLETED' | 'EVALUATED' | 'IN_PROGRESS' = 'EVALUATED') {
  const f = await resultsJob(ctx);
  const c = await addCandidate(ctx, f, {
    firstName: 'Jane',
    lastName: 'Doe',
    status,
    sessionStatus: status === 'IN_PROGRESS' ? 'ACTIVE' : 'COMPLETED',
    scores: status === 'EVALUATED' ? { pg: 4, node: 3, comms: 4 } : undefined,
  });
  return { ...f, appId: c.application.id };
}

const statusOf = async (id: string) =>
  (await ctx.prisma.application.findUniqueOrThrow({ where: { id } })).status;

describe('POST /applications/:id/decision', () => {
  it('ADVANCE moves the candidate to ADVANCED, audited with who and the note', async () => {
    const f = await interviewed();
    const res = await f.recruiterAgent
      .post(decision(f.appId))
      .send({ decision: 'ADVANCE', note: '  Strong database depth.  ' })
      .expect(201);
    const body = recordDecisionResponseSchema.parse(res.body);
    expect(body).toMatchObject({
      applicationStatus: 'ADVANCED',
      decision: {
        decision: 'ADVANCE',
        note: 'Strong database depth.',
        decidedBy: { id: f.recruiter.id, name: f.recruiter.name },
      },
    });
    expect(await statusOf(f.appId)).toBe('ADVANCED');
    // Reflected in the pipeline the recruiter sees.
    const pipeline = await f.recruiterAgent
      .get(`/api/v1/jobs/${f.job.id}/applications`)
      .expect(200);
    expect(pipeline.body.data[0].status).toBe('ADVANCED');
    const summary = await f.recruiterAgent.get('/api/v1/dashboard/summary').expect(200);
    expect(summary.body.kpis.awaitingReview).toBe(0);
    expect(summary.body.pipeline.ADVANCED).toBe(1);
    expect(summary.body.recentActivity[0]).toMatchObject({
      type: 'DECISION_RECORDED',
      decision: 'ADVANCE',
      actorName: f.recruiter.name,
    });
  });

  it('REJECT moves to REJECTED (also after advancing); a blank note is stored as null', async () => {
    const f = await interviewed('COMPLETED');
    await f.recruiterAgent.post(decision(f.appId)).send({ decision: 'ADVANCE' }).expect(201);
    const res = await f.recruiterAgent
      .post(decision(f.appId))
      .send({ decision: 'REJECT', note: '   ' })
      .expect(201);
    expect(res.body).toMatchObject({ applicationStatus: 'REJECTED', decision: { note: null } });
    expect(await statusOf(f.appId)).toBe('REJECTED');
    expect(await ctx.prisma.applicationDecision.count({ where: { applicationId: f.appId } })).toBe(
      2,
    );
  });

  it('HOLD records the review without moving the candidate', async () => {
    const f = await interviewed();
    const res = await f.recruiterAgent
      .post(decision(f.appId))
      .send({ decision: 'HOLD', note: 'Waiting for the second panel.' })
      .expect(201);
    expect(res.body.applicationStatus).toBe('EVALUATED');
    expect(await statusOf(f.appId)).toBe('EVALUATED');
  });

  it('409 before the interview is over, for a repeated move and after rejection', async () => {
    const live = await interviewed('IN_PROGRESS');
    const early = await live.recruiterAgent
      .post(decision(live.appId))
      .send({ decision: 'ADVANCE' })
      .expect(409);
    expect(early.body.error.details).toMatchObject({ reason: 'NOT_DECIDABLE' });

    const f = await interviewed();
    await f.recruiterAgent.post(decision(f.appId)).send({ decision: 'ADVANCE' }).expect(201);
    const twice = await f.recruiterAgent
      .post(decision(f.appId))
      .send({ decision: 'ADVANCE' })
      .expect(409);
    expect(twice.body.error.details).toMatchObject({ reason: 'INVALID_TRANSITION' });
    await f.recruiterAgent.post(decision(f.appId)).send({ decision: 'HOLD' }).expect(409);
    await f.recruiterAgent.post(decision(f.appId)).send({ decision: 'REJECT' }).expect(201);
    await f.recruiterAgent.post(decision(f.appId)).send({ decision: 'HOLD' }).expect(409);
  });

  it('validates the body; viewers 403; other organisations 404; signed out 401', async () => {
    const f = await interviewed();
    await f.recruiterAgent.post(decision(f.appId)).send({ decision: 'MAYBE' }).expect(400);
    await f.recruiterAgent
      .post(decision(f.appId))
      .send({ decision: 'HOLD', note: 'x'.repeat(2001) })
      .expect(400);
    await f.recruiterAgent
      .post(decision(f.appId))
      .send({ decision: 'HOLD', extra: true })
      .expect(400);
    await f.viewerAgent.post(decision(f.appId)).send({ decision: 'ADVANCE' }).expect(403);
    const other = await createOrgWithTeam(ctx.prisma);
    const outsider = await loginAgent(ctx.app, other.recruiter.email);
    await outsider.post(decision(f.appId)).send({ decision: 'ADVANCE' }).expect(404);
    await request(ctx.app).post(decision(f.appId)).send({ decision: 'ADVANCE' }).expect(401);
    expect(await statusOf(f.appId)).toBe('EVALUATED');
  });

  it('admins can decide too', async () => {
    const f = await interviewed();
    const admin = await loginAgent(ctx.app, f.admin.email);
    await admin.post(decision(f.appId)).send({ decision: 'REJECT' }).expect(201);
  });
});

describe('/applications/:id/notes', () => {
  it('recruiters add notes; every role reads them, oldest first', async () => {
    const f = await interviewed();
    const first = await f.recruiterAgent
      .post(notes(f.appId))
      .send({ body: '  Clear examples on indexing.  ' })
      .expect(201);
    expect(first.body).toMatchObject({
      body: 'Clear examples on indexing.',
      author: { id: f.recruiter.id, name: f.recruiter.name },
    });
    const admin = await loginAgent(ctx.app, f.admin.email);
    await admin.post(notes(f.appId)).send({ body: 'Agree, next round.' }).expect(201);

    const res = await f.viewerAgent.get(notes(f.appId)).expect(200);
    const list = reviewNoteListSchema.parse(res.body);
    expect(list.data.map((n) => n.body)).toEqual([
      'Clear examples on indexing.',
      'Agree, next round.',
    ]);
  });

  it('400 empty or too long; 403 viewer; 404 other organisation; 401 signed out', async () => {
    const f = await interviewed();
    await f.recruiterAgent.post(notes(f.appId)).send({ body: '   ' }).expect(400);
    await f.recruiterAgent
      .post(notes(f.appId))
      .send({ body: 'x'.repeat(5001) })
      .expect(400);
    await f.viewerAgent.post(notes(f.appId)).send({ body: 'Looks good.' }).expect(403);
    const other = await createOrgWithTeam(ctx.prisma);
    const outsider = await loginAgent(ctx.app, other.recruiter.email);
    await outsider.get(notes(f.appId)).expect(404);
    await outsider.post(notes(f.appId)).send({ body: 'Hi' }).expect(404);
    await request(ctx.app).get(notes(f.appId)).expect(401);
    expect(await ctx.prisma.reviewNote.count()).toBe(0);
  });
});
