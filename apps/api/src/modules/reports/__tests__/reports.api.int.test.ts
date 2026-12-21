import {
  candidateReportSchema,
  dashboardSummarySchema,
  EVALUATION_DISCLAIMER,
  jobResultsSchema,
  type CandidateReport,
  type JobResults,
} from '@aiinterviewer/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { extractDocumentText } from '../../../lib/document-text';
import { createJob, createOrgWithTeam } from '../../../test/factories';
import { setupIntegration } from '../../../test/integration/setup';
import { addCandidate, resultsJob, type ResultsJob } from '../../../test/report-helpers';

// F11-S2/S3/S4/S10 — dashboard summary, review queue, job results, candidate report and PDF.

const ctx = setupIntegration();
const T0 = new Date('2026-12-01T09:00:00Z');
const minutes = (n: number) => new Date(T0.getTime() + n * 60_000);

/**
 * Ada 4.5 (STRONG_YES), Ben 3.6 (YES), Cara 2.86 (MAYBE, Node.js unscored), Dan interviewed but
 * not evaluated, Eve not invited, Finn mid-interview.
 */
async function seeded() {
  const f = await resultsJob(ctx);
  const ada = await addCandidate(ctx, f, {
    firstName: 'Ada',
    lastName: 'Lovelace',
    email: 'ada.lovelace@example.com',
    scores: { pg: 5, node: 4, comms: 4 },
    endedAt: minutes(10),
  });
  const ben = await addCandidate(ctx, f, {
    firstName: 'Ben',
    lastName: 'Brown',
    scores: { pg: 3, node: 5, comms: 3 },
    endedAt: minutes(20),
  });
  const cara = await addCandidate(ctx, f, {
    firstName: 'Cara',
    lastName: 'Cole',
    scores: { pg: 2, node: null, comms: 5 },
    endedAt: minutes(30),
  });
  const dan = await addCandidate(ctx, f, {
    firstName: 'Dan',
    lastName: 'Dunn',
    endedAt: minutes(40),
  });
  const eve = await addCandidate(ctx, f, {
    firstName: 'Eve',
    lastName: 'Evans',
    status: 'NEW',
    sessionStatus: null,
  });
  const finn = await addCandidate(ctx, f, {
    firstName: 'Finn',
    lastName: 'Fox',
    status: 'IN_PROGRESS',
    sessionStatus: 'ACTIVE',
  });
  return { ...f, ada, ben, cara, dan, eve, finn };
}

const results = (f: ResultsJob, query = '') => `/api/v1/jobs/${f.job.id}/results${query}`;
const names = (body: JobResults) => body.data.map((r) => r.candidate.firstName);

describe('GET /dashboard/summary', () => {
  it('counts KPIs, pipeline, average score, activity and jobs needing attention', async () => {
    const f = await seeded();
    await createJob(ctx.prisma, { orgId: f.org.id, status: 'OPEN', title: 'Data Analyst' });
    await createJob(ctx.prisma, { orgId: f.org.id, status: 'DRAFT', title: 'Draft role' });
    // Another organisation's data never counts.
    const other = await resultsJob(ctx, 'Other org job');
    await addCandidate(ctx, other, {
      firstName: 'Zed',
      lastName: 'Zane',
      scores: { pg: 1, node: 1, comms: 1 },
    });

    const res = await f.recruiterAgent.get('/api/v1/dashboard/summary').expect(200);
    const body = dashboardSummarySchema.parse(res.body);
    expect(body.kpis).toEqual({
      openJobs: 2,
      invitesSent: 5,
      interviewsInProgress: 1,
      interviewsCompleted: 4,
      awaitingReview: 4,
    });
    expect(body.pipeline).toEqual({
      NEW: 1,
      INVITED: 0,
      IN_PROGRESS: 1,
      COMPLETED: 1,
      EVALUATED: 3,
      REJECTED: 0,
      ADVANCED: 0,
      EXPIRED: 0,
    });
    expect(body.averageOverallScore).toBe(3.65);
    expect(body.evaluatedCount).toBe(3);
    expect(body.disclaimer).toBe(EVALUATION_DISCLAIMER);
    expect(body.jobsNeedingAttention).toEqual([
      {
        jobId: f.job.id,
        title: 'Platform Engineer',
        awaitingReview: 4,
        inProgress: 1,
        totalCandidates: 6,
        templateApproved: true,
      },
      expect.objectContaining({
        title: 'Data Analyst',
        awaitingReview: 0,
        templateApproved: false,
      }),
    ]);
    // Newest first: Dan's interview (40), Cara's evaluation (31), Cara's interview (30), …
    expect(body.recentActivity.slice(0, 3).map((a) => [a.type, a.candidateName])).toEqual([
      ['INTERVIEW_COMPLETED', 'Dan Dunn'],
      ['EVALUATION_COMPLETED', 'Cara Cole'],
      ['INTERVIEW_COMPLETED', 'Cara Cole'],
    ]);
    expect(body.recentActivity).toHaveLength(7);
    expect(body.recentActivity.every((a) => a.jobTitle === 'Platform Engineer')).toBe(true);
  });

  it('works for an empty organisation and for viewers; 401 signed out', async () => {
    const f = await resultsJob(ctx);
    const res = await f.viewerAgent.get('/api/v1/dashboard/summary').expect(200);
    expect(res.body.averageOverallScore).toBeNull();
    expect(res.body.kpis.awaitingReview).toBe(0);
    expect(res.body.recentActivity).toEqual([]);
    await request(ctx.app).get('/api/v1/dashboard/summary').expect(401);
  });
});

describe('GET /dashboard/review-queue', () => {
  it('lists interviewed candidates with no decision, longest waiting first, paginated', async () => {
    const f = await seeded();
    const res = await f.viewerAgent.get('/api/v1/dashboard/review-queue?pageSize=3').expect(200);
    expect(res.body.meta).toEqual({ page: 1, pageSize: 3, total: 4 });
    expect(
      res.body.data.map((r: { candidate: { firstName: string } }) => r.candidate.firstName),
    ).toEqual(['Ada', 'Ben', 'Cara']);
    expect(res.body.data[0]).toMatchObject({
      job: { id: f.job.id, title: 'Platform Engineer' },
      overallScore: 4.5,
      recommendation: 'STRONG_YES',
      evaluationStatus: 'COMPLETED',
    });

    await f.recruiterAgent
      .post(`/api/v1/applications/${f.ada.application.id}/decision`)
      .send({ decision: 'HOLD' })
      .expect(201);
    const after = await f.viewerAgent.get('/api/v1/dashboard/review-queue').expect(200);
    expect(after.body.meta.total).toBe(3);
  });
});

describe('GET /jobs/:jobId/results', () => {
  it('lists interviewed candidates only, sorted by overall score (missing last)', async () => {
    const f = await seeded();
    const res = await f.viewerAgent.get(results(f)).expect(200);
    const body = jobResultsSchema.parse(res.body);
    expect(names(body)).toEqual(['Ada', 'Ben', 'Cara', 'Dan']);
    expect(body.meta).toEqual({ page: 1, pageSize: 20, total: 4 });
    expect(body.skills.map((s) => [s.name, s.weight, s.mustHave])).toEqual([
      ['PostgreSQL', 5, true],
      ['Node.js', 3, false],
      ['Communication', 2, false],
    ]);
    const cara = body.data[2]!;
    expect(cara.evaluation).toMatchObject({ overallScore: 2.86, recommendation: 'MAYBE' });
    expect(cara.scores.find((s) => s.skillId === f.skills.node.id)).toMatchObject({
      score: null,
      insufficientData: true,
    });
    expect(body.data[3]).toMatchObject({ evaluation: null, scores: [], status: 'COMPLETED' });
  });

  it('sorts by a skill score both ways, missing scores always last', async () => {
    const f = await seeded();
    const desc = await f.recruiterAgent
      .get(results(f, `?sort=skill&skillId=${f.skills.node.id}`))
      .expect(200);
    expect(names(desc.body)).toEqual(['Ben', 'Ada', 'Cara', 'Dan']);
    const asc = await f.recruiterAgent
      .get(results(f, `?sort=skill&skillId=${f.skills.node.id}&order=asc`))
      .expect(200);
    expect(names(asc.body)).toEqual(['Ada', 'Ben', 'Cara', 'Dan']);
    const pg = await f.recruiterAgent
      .get(results(f, `?sort=skill&skillId=${f.skills.pg.id}&order=asc`))
      .expect(200);
    expect(names(pg.body)).toEqual(['Cara', 'Ben', 'Ada', 'Dan']);
  });

  it('sorts by name and completion, filters by status and recommendation, and pages', async () => {
    const f = await seeded();
    const byName = await f.recruiterAgent.get(results(f, '?sort=name&order=asc')).expect(200);
    expect(names(byName.body)).toEqual(['Ben', 'Cara', 'Dan', 'Ada']);
    const recent = await f.recruiterAgent.get(results(f, '?sort=completed')).expect(200);
    expect(names(recent.body)).toEqual(['Dan', 'Cara', 'Ben', 'Ada']);
    const evaluated = await f.recruiterAgent.get(results(f, '?status=COMPLETED')).expect(200);
    expect(names(evaluated.body)).toEqual(['Dan']);
    const yes = await f.recruiterAgent.get(results(f, '?recommendation=YES')).expect(200);
    expect(names(yes.body)).toEqual(['Ben']);
    const page2 = await f.recruiterAgent.get(results(f, '?pageSize=2&page=2')).expect(200);
    expect(names(page2.body)).toEqual(['Cara', 'Dan']);
    expect(page2.body.meta.total).toBe(4);
  });

  it('shows overrides and the latest decision', async () => {
    const f = await seeded();
    const pgScore = f.ben.evaluation!.skillScores.find((s) => s.skillId === f.skills.pg.id)!;
    await f.recruiterAgent
      .post(`/api/v1/skill-scores/${pgScore.id}/override`)
      .send({ score: 5, reason: 'Strong follow-up on indexing trade-offs.' })
      .expect(200);
    await f.recruiterAgent
      .post(`/api/v1/applications/${f.ben.application.id}/decision`)
      .send({ decision: 'ADVANCE' })
      .expect(201);
    const res = await f.recruiterAgent.get(results(f)).expect(200);
    const ben = (res.body as JobResults).data.find((r) => r.candidate.firstName === 'Ben')!;
    expect(ben).toMatchObject({
      status: 'ADVANCED',
      latestDecision: 'ADVANCE',
      evaluation: { overallScore: 4.6, aiOverallScore: 3.6, overridden: true },
    });
    expect(ben.scores.find((s) => s.skillId === f.skills.pg.id)).toMatchObject({
      score: 5,
      aiScore: 3,
      overridden: true,
    });
  });

  it('400 for sort=skill without a skill, 404 for a foreign skill, job or organisation', async () => {
    const f = await seeded();
    const other = await resultsJob(ctx);
    const bad = await f.recruiterAgent.get(results(f, '?sort=skill')).expect(400);
    expect(bad.body.error.details[0]).toMatchObject({ path: 'skillId' });
    await f.recruiterAgent.get(results(f, `?sort=skill&skillId=${other.skills.pg.id}`)).expect(404);
    await other.recruiterAgent.get(results(f)).expect(404);
    await request(ctx.app).get(results(f)).expect(401);
  });
});

/** Replaces ids, timestamps and random parts so the report can be compared as a snapshot. */
function normalise(report: CandidateReport): unknown {
  return JSON.parse(
    JSON.stringify(report)
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<id>')
      .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g, '<date>')
      .replace(/(Acme|User) [\w-]+/g, '$1 <n>'),
  );
}

describe('GET /applications/:id/report', () => {
  it('assembles every report section', async () => {
    const f = await seeded();
    const appId = f.ada.application.id;
    await ctx.prisma.sessionEvent.createMany({
      data: [
        { sessionId: f.ada.session!.id, type: 'TAB_HIDDEN', createdAt: minutes(2) },
        { sessionId: f.ada.session!.id, type: 'TAB_VISIBLE', createdAt: minutes(3) },
        {
          sessionId: f.ada.session!.id,
          type: 'PASTE',
          payload: { chars: 42 },
          createdAt: minutes(4),
        },
      ],
    });
    const pgScore = f.ada.evaluation!.skillScores.find((s) => s.skillId === f.skills.pg.id)!;
    await f.recruiterAgent
      .post(`/api/v1/skill-scores/${pgScore.id}/override`)
      .send({ score: 4, reason: 'Did not discuss index maintenance cost.' })
      .expect(200);
    await f.recruiterAgent
      .post(`/api/v1/applications/${appId}/notes`)
      .send({ body: 'Great depth on PostgreSQL; check Node.js in the next round.' })
      .expect(201);
    await f.recruiterAgent
      .post(`/api/v1/applications/${appId}/decision`)
      .send({ decision: 'ADVANCE', note: 'Move to the system design round.' })
      .expect(201);

    const res = await f.viewerAgent.get(`/api/v1/applications/${appId}/report`).expect(200);
    const report = candidateReportSchema.parse(res.body);
    expect(report.eventSummary).toEqual({ tabSwitches: 1, pastes: 1, reconnects: 0 });
    expect(report.evaluation!.skillScores[0]!.overrides[0]).toMatchObject({
      oldScore: 5,
      newScore: 4,
      reason: 'Did not discuss index maintenance cost.',
    });
    expect(report.transcript.map((m) => m.seq)).toEqual([1, 2, 3]);
    expect(normalise(report)).toMatchSnapshot();
  });

  it('works before any interview', async () => {
    const f = await seeded();
    const res = await f.recruiterAgent
      .get(`/api/v1/applications/${f.eve.application.id}/report`)
      .expect(200);
    expect(res.body).toMatchObject({
      interview: null,
      evaluation: null,
      transcript: [],
      events: [],
      decisions: [],
      notes: [],
    });
  });

  it('404 across organisations and for unknown ids; 401 signed out', async () => {
    const f = await seeded();
    const other = await createOrgWithTeam(ctx.prisma);
    const { loginAgent } = await import('../../../test/auth-helpers');
    const outsider = await loginAgent(ctx.app, other.recruiter.email);
    await outsider.get(`/api/v1/applications/${f.ada.application.id}/report`).expect(404);
    await outsider.get(`/api/v1/applications/${f.ada.application.id}/report.pdf`).expect(404);
    await f.recruiterAgent
      .get('/api/v1/applications/00000000-0000-4000-8000-000000000000/report')
      .expect(404);
    await request(ctx.app).get(`/api/v1/applications/${f.ada.application.id}/report`).expect(401);
  });
});

describe('GET /applications/:id/report.pdf', () => {
  it('renders the report content and leaves internal fields out', async () => {
    const f = await seeded();
    const appId = f.ada.application.id;
    await f.recruiterAgent
      .post(`/api/v1/applications/${appId}/notes`)
      .send({ body: 'Strong candidate for the platform team.' })
      .expect(201);

    const res = await f.viewerAgent
      .get(`/api/v1/applications/${appId}/report.pdf`)
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    // Embedded Unicode font, not the Windows-1252 standard fonts.
    expect((res.body as Buffer).toString('latin1')).toMatch(/DejaVuSans/);
    expect((res.body as Buffer).toString('latin1')).not.toMatch(/\/BaseFont \/Helvetica/);
    expect(res.headers['content-disposition']).toContain('interview-report-ada-lovelace.pdf');
    expect(res.headers['cache-control']).toBe('private, no-store');

    const text = (await extractDocumentText(res.body as Buffer, 'pdf')).replace(/\s+/g, ' ');
    for (const expected of [
      'Interview report',
      'Ada Lovelace',
      'Platform Engineer',
      EVALUATION_DISCLAIMER,
      'Overall score: 4.50 / 5',
      'Recommendation: Strong yes',
      'PostgreSQL — 5 / 5',
      'I added a composite index',
      'Strong candidate for the platform team.',
      'Tab switches: 0',
      '#2 Candidate',
    ]) {
      expect(text).toContain(expected);
    }
    expect(text).not.toContain('internal-model-id-should-not-leak');
    expect(text).not.toContain('skill-score@v1');
    expect(text).not.toContain(f.ada.evaluation!.id);
  });
});
