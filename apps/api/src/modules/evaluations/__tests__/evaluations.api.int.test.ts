import { EVALUATION_DISCLAIMER, evaluationSchema, type Evaluation } from '@aiinterviewer/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import { finishedInterview, scriptGoodEvaluation } from '../../../test/evaluation-helpers';
import { setupIntegration } from '../../../test/integration/setup';

// F10-S8 — evaluation API: get (every role), re-run and override (ADMIN, RECRUITER), with audit,
// recomputation in code, conflicts and cross-tenant isolation.

const ctx = setupIntegration();
const base = (applicationId: string) => `/api/v1/applications/${applicationId}/evaluation`;
const override = (skillScoreId: string) => `/api/v1/skill-scores/${skillScoreId}/override`;

beforeEach(() => scriptGoodEvaluation(ctx));

/** A finished interview whose automatic evaluation has run. */
async function evaluated(options: Parameters<typeof finishedInterview>[1] = {}) {
  const f = await finishedInterview(ctx, options);
  await ctx.evaluationQueue.enqueue({ orgId: f.org.id, sessionId: f.session.id });
  await ctx.runEvaluations();
  const evaluation = (await f.recruiterAgent.get(base(f.application.id)).expect(200))
    .body as Evaluation;
  const pg = evaluation.skillScores.find((s) => s.skillName === 'PostgreSQL')!;
  const node = evaluation.skillScores.find((s) => s.skillName === 'Node.js')!;
  return { ...f, evaluation, pg, node };
}

describe('GET /applications/:id/evaluation', () => {
  it('returns the evaluation with verified evidence, labelled as AI-assisted, to every role', async () => {
    const f = await evaluated();
    expect(evaluationSchema.parse(f.evaluation)).toEqual(f.evaluation);
    expect(f.evaluation).toMatchObject({
      status: 'COMPLETED',
      overallScore: 3.63,
      recommendation: 'YES',
      disclaimer: EVALUATION_DISCLAIMER,
      sessionId: f.session.id,
    });
    expect(f.pg).toMatchObject({ score: 4, aiScore: 4, insufficientData: false, overrides: [] });
    expect(f.pg.evidence[0]).toMatchObject({
      seq: 2,
      quote: 'added a composite index on account_id and issued_at',
    });

    const viewer = await f.viewerAgent.get(base(f.application.id)).expect(200);
    expect(viewer.body.id).toBe(f.evaluation.id);
  });

  it('404 before any evaluation, and for an unknown application', async () => {
    const f = await finishedInterview(ctx);
    const none = await f.recruiterAgent.get(base(f.application.id)).expect(404);
    expect(none.body.error.message).toMatch(/no evaluation yet/);
    await f.recruiterAgent.get(base('00000000-0000-4000-8000-000000000000')).expect(404);
    await f.recruiterAgent.get(base('not-a-uuid')).expect(400);
  });

  it('401 when signed out; 404 across organisations', async () => {
    const f = await evaluated();
    const other = await finishedInterview(ctx);
    await request(ctx.app).get(base(f.application.id)).expect(401);
    await other.recruiterAgent.get(base(f.application.id)).expect(404);
  });
});

describe('POST /applications/:id/evaluation/rerun', () => {
  it('queues a new evaluation (history kept) that becomes current when done', async () => {
    const f = await evaluated();
    const res = await f.recruiterAgent.post(`${base(f.application.id)}/rerun`).expect(202);
    expect(res.body).toMatchObject({
      status: 'PENDING',
      requestedById: f.recruiter.id,
      skillScores: [],
    });
    expect(ctx.evaluationQueue.jobs).toEqual([
      { orgId: f.org.id, sessionId: f.session.id, evaluationId: res.body.id },
    ]);
    // Pending: GET shows the new one; a second re-run is refused.
    expect((await f.recruiterAgent.get(base(f.application.id))).body.status).toBe('PENDING');
    const again = await f.recruiterAgent.post(`${base(f.application.id)}/rerun`).expect(409);
    expect(again.body.error.details).toEqual({ reason: 'EVALUATION_IN_PROGRESS' });

    await ctx.runEvaluations();
    const current = (await f.recruiterAgent.get(base(f.application.id)).expect(200)).body;
    expect(current).toMatchObject({ id: res.body.id, status: 'COMPLETED', overallScore: 3.63 });
    expect(await ctx.prisma.evaluation.count({ where: { applicationId: f.application.id } })).toBe(
      2,
    );
  });

  it('evaluates an abandoned interview on request, without changing the application status', async () => {
    const f = await finishedInterview(ctx, {
      sessionStatus: 'ABANDONED',
      applicationStatus: 'IN_PROGRESS',
    });
    await f.recruiterAgent.post(`${base(f.application.id)}/rerun`).expect(202);
    await ctx.runEvaluations();
    expect((await f.recruiterAgent.get(base(f.application.id))).body.status).toBe('COMPLETED');
    expect(
      (await ctx.prisma.application.findUnique({ where: { id: f.application.id } }))!.status,
    ).toBe('IN_PROGRESS');
  });

  it('409 when there is no finished interview', async () => {
    const f = await finishedInterview(ctx, {
      sessionStatus: 'ACTIVE',
      applicationStatus: 'IN_PROGRESS',
    });
    const res = await f.recruiterAgent.post(`${base(f.application.id)}/rerun`).expect(409);
    expect(res.body.error.details).toEqual({ reason: 'NO_FINISHED_INTERVIEW' });
  });

  it('503 and nothing left behind when the queue is down', async () => {
    const f = await evaluated();
    ctx.evaluationQueue.failNextEnqueues(1);
    await f.recruiterAgent.post(`${base(f.application.id)}/rerun`).expect(503);
    expect(await ctx.prisma.evaluation.count({ where: { applicationId: f.application.id } })).toBe(
      1,
    );
  });

  it('VIEWER 403; 404 across organisations', async () => {
    const f = await evaluated();
    const other = await finishedInterview(ctx);
    await f.viewerAgent.post(`${base(f.application.id)}/rerun`).expect(403);
    await other.recruiterAgent.post(`${base(f.application.id)}/rerun`).expect(404);
    expect(ctx.evaluationQueue.jobs).toEqual([]);
  });
});

describe('POST /skill-scores/:id/override', () => {
  const reason = 'The candidate described the index design in more depth on the call.';

  it('changes the score, keeps the AI score, audits who/when/why and recomputes in code', async () => {
    const f = await evaluated();
    const res = await f.recruiterAgent
      .post(override(f.node.id))
      .send({ score: 5, reason })
      .expect(200);
    const updated = res.body as Evaluation;
    const node = updated.skillScores.find((s) => s.id === f.node.id)!;
    expect(node).toMatchObject({ score: 5, aiScore: 3 });
    expect(node.overrides).toEqual([
      {
        id: expect.any(String),
        userId: f.recruiter.id,
        userName: f.recruiter.name,
        oldScore: 3,
        newScore: 5,
        reason,
        createdAt: expect.any(String),
      },
    ]);
    // (5×4 + 3×5) / 8 = 4.375 → 4.38, STRONG_YES; the AI's originals are kept.
    expect(updated).toMatchObject({
      overallScore: 4.38,
      recommendation: 'STRONG_YES',
      aiOverallScore: 3.63,
      aiRecommendation: 'YES',
    });
    const audit = await ctx.prisma.scoreOverride.findMany({ where: { skillScoreId: f.node.id } });
    expect(audit).toHaveLength(1);
  });

  it('can score a skill that had insufficient data', async () => {
    const f = await evaluated({ answerNode: false });
    expect(f.node).toMatchObject({ score: null, insufficientData: true });
    const res = await f.recruiterAgent
      .post(override(f.node.id))
      .send({ score: 2, reason })
      .expect(200);
    const node = (res.body as Evaluation).skillScores.find((s) => s.id === f.node.id)!;
    expect(node).toMatchObject({ score: 2, aiScore: null, insufficientData: false });
    expect(node.overrides[0]).toMatchObject({ oldScore: null, newScore: 2 });
  });

  it('400 for a missing reason, an invalid score or an unchanged score', async () => {
    const f = await evaluated();
    await f.recruiterAgent.post(override(f.pg.id)).send({ score: 5, reason: 'short' }).expect(400);
    await f.recruiterAgent.post(override(f.pg.id)).send({ score: 6, reason }).expect(400);
    await f.recruiterAgent.post(override(f.pg.id)).send({ score: 5 }).expect(400);
    const same = await f.recruiterAgent
      .post(override(f.pg.id))
      .send({ score: 4, reason })
      .expect(400);
    expect(same.body.error.message).toMatch(/same as the current/);
    expect(await ctx.prisma.scoreOverride.count({ where: { skillScoreId: f.pg.id } })).toBe(0);
  });

  it('409 for an evaluation that is no longer current', async () => {
    const f = await evaluated();
    await f.recruiterAgent.post(`${base(f.application.id)}/rerun`).expect(202);
    await ctx.runEvaluations();
    const res = await f.recruiterAgent
      .post(override(f.pg.id))
      .send({ score: 5, reason })
      .expect(409);
    expect(res.body.error.details).toEqual({ reason: 'EVALUATION_NOT_CURRENT' });
  });

  it('VIEWER 403; signed out 401; 404 across organisations', async () => {
    const f = await evaluated();
    const other = await finishedInterview(ctx);
    await f.viewerAgent.post(override(f.pg.id)).send({ score: 5, reason }).expect(403);
    await request(ctx.app).post(override(f.pg.id)).send({ score: 5, reason }).expect(401);
    await other.recruiterAgent.post(override(f.pg.id)).send({ score: 5, reason }).expect(404);
    expect(await ctx.prisma.scoreOverride.count({ where: { skillScoreId: f.pg.id } })).toBe(0);
  });
});
