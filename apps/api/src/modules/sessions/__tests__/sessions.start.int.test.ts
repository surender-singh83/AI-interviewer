import { sessionStateSchema } from '@aiinterviewer/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { consentedCandidate } from '../../../test/candidate-helpers';
import { templateQuestions } from '../../../test/factories';
import { setupIntegration } from '../../../test/integration/setup';
import { DEFAULT_ORCHESTRATOR_CONFIG as CONFIG } from '../session.orchestrator';

// F09-S4 — POST /api/v1/session/start: create on first call, resume afterwards.

const ctx = setupIntegration();
const START = '/api/v1/session/start';

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);

async function started(options: Parameters<typeof consentedCandidate>[1] = {}) {
  const c = await consentedCandidate(ctx, options);
  const res = await c.agent.post(START).expect(200);
  const session = await ctx.prisma.interviewSession.findFirstOrThrow({
    where: { applicationId: c.application.id },
  });
  return { ...c, res, session };
}

const events = (sessionId: string) =>
  ctx.prisma.sessionEvent.findMany({ where: { sessionId }, orderBy: { createdAt: 'asc' } });

describe('POST /session/start: access', () => {
  it('needs the candidate session cookie', async () => {
    const res = await request(ctx.app).post(START).expect(401);
    expect(res.body.error.code).toBeDefined();
  });

  it('refuses a session whose invite was revoked', async () => {
    const { agent, recruiterAgent, application } = await consentedCandidate(ctx);
    await recruiterAgent.post(`/api/v1/applications/${application.id}/invite/revoke`).expect(200);
    await agent.post(START).expect(401);
  });

  it('a staff login is not a candidate session', async () => {
    const { recruiterAgent } = await consentedCandidate(ctx);
    await recruiterAgent.post(START).expect(401);
  });
});

describe('POST /session/start: first start', () => {
  it('creates an ACTIVE session on the first planned question, with no AI call', async () => {
    const { res, session, template, application } = await started();
    const { sections, questions } = await templateQuestions(ctx.prisma, template.id);

    const state = sessionStateSchema.parse(res.body);
    expect(state).toMatchObject({
      id: session.id,
      status: 'ACTIVE',
      endReason: null,
      endedAt: null,
      turn: 'INTERVIEWER',
      progress: {
        questionNumber: 1,
        questionCount: 3,
        sectionNumber: 1,
        sectionCount: 2,
        sectionTitle: 'Section 1',
      },
      timer: { durationSeconds: 1800, running: true },
      messages: [],
    });
    expect(state.timer.elapsedSeconds).toBeLessThanOrEqual(1);
    expect(state.timer.remainingSeconds).toBeGreaterThanOrEqual(1799);
    expect(res.headers['cache-control']).toBe('no-store');

    expect(session).toMatchObject({
      templateId: template.id,
      currentSectionId: sections[0]!.id,
      currentQuestionId: questions[0]!.id,
      elapsedSeconds: 0,
    });
    expect(session.startedAt).not.toBeNull();
    expect(session.activeSince).toEqual(session.startedAt);
    const app = await ctx.prisma.application.findUniqueOrThrow({ where: { id: application.id } });
    expect(app.status).toBe('IN_PROGRESS');
    expect(ctx.llm.calls).toHaveLength(0);
  });

  it('never exposes template internals to the candidate', async () => {
    const { res, template } = await started();
    const body = JSON.stringify(res.body);
    expect(body).not.toContain('Demo intent');
    expect(body).not.toContain('A concrete example');
    expect(body).not.toContain(template.id);
  });

  it("freezes the job's interview settings at start", async () => {
    const { agent, job, session } = await started({
      settings: { durationMinutes: 45, allowFollowUps: false },
    });
    expect(session).toMatchObject({ durationMinutes: 45, allowFollowUps: false });

    await ctx.prisma.jobInterviewSettings.update({
      where: { jobId: job.id },
      data: { durationMinutes: 20, allowFollowUps: true },
    });
    const again = await agent.post(START).expect(200);
    expect(again.body.timer.durationSeconds).toBe(45 * 60);
    const after = await ctx.prisma.interviewSession.findUniqueOrThrow({
      where: { id: session.id },
    });
    expect(after).toMatchObject({ durationMinutes: 45, allowFollowUps: false });
  });

  it('keeps the template version it started on after a newer one is approved', async () => {
    const { agent, session, template, org, job } = await started();
    await ctx.prisma.interviewTemplate.update({
      where: { id: template.id },
      data: { status: 'SUPERSEDED' },
    });
    await ctx.prisma.interviewTemplate.create({
      data: {
        orgId: org.id,
        jobId: job.id,
        version: 2,
        status: 'APPROVED',
        approvedAt: new Date(),
      },
    });
    const again = await agent.post(START).expect(200);
    expect(again.body.progress.questionCount).toBe(3);
    const after = await ctx.prisma.interviewSession.findUniqueOrThrow({
      where: { id: session.id },
    });
    expect(after.templateId).toBe(template.id);
  });

  it('409 when the job no longer has an approved template', async () => {
    const { agent, template } = await consentedCandidate(ctx);
    await ctx.prisma.interviewTemplate.update({
      where: { id: template.id },
      data: { status: 'SUPERSEDED' },
    });
    const res = await agent.post(START).expect(409);
    expect(res.body.error.details).toEqual({ reason: 'TEMPLATE_NOT_APPROVED' });
    expect(await ctx.prisma.interviewSession.count()).toBe(0);
  });

  it('409 when the approved template has no questions', async () => {
    const { agent } = await consentedCandidate(ctx, { sections: [] });
    const res = await agent.post(START).expect(409);
    expect(res.body.error.details).toEqual({ reason: 'TEMPLATE_EMPTY' });
  });

  it('concurrent starts (double click, two tabs) create one session', async () => {
    const { agent, application } = await consentedCandidate(ctx);
    const [a, b] = await Promise.all([agent.post(START), agent.post(START)]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(a.body.id).toBe(b.body.id);
    expect(
      await ctx.prisma.interviewSession.count({ where: { applicationId: application.id } }),
    ).toBe(1);
  });
});

describe('POST /session/start: resume', () => {
  it('returns the same session with the full, ordered history and records a reconnect', async () => {
    const { agent, session } = await started();
    await ctx.prisma.sessionMessage.createMany({
      data: [
        { sessionId: session.id, seq: 2, role: 'CANDIDATE', content: 'My answer' },
        { sessionId: session.id, seq: 1, role: 'INTERVIEWER', content: 'Hello. Demo question 1?' },
        { sessionId: session.id, seq: 3, role: 'INTERVIEWER', content: 'Thanks. Demo question 2?' },
      ],
    });

    const res = await agent.post(START).expect(200);
    expect(res.body.id).toBe(session.id);
    expect(
      res.body.messages.map((m: { seq: number; role: string; content: string }) => [
        m.seq,
        m.role,
        m.content,
      ]),
    ).toEqual([
      [1, 'INTERVIEWER', 'Hello. Demo question 1?'],
      [2, 'CANDIDATE', 'My answer'],
      [3, 'INTERVIEWER', 'Thanks. Demo question 2?'],
    ]);
    expect(res.body.turn).toBe('CANDIDATE');
    expect((await events(session.id)).map((e) => e.type)).toEqual(['RECONNECT']);
    expect(await ctx.prisma.interviewSession.count()).toBe(1);
  });

  it("is the interviewer's turn again after the candidate's last answer (system notes ignored)", async () => {
    const { agent, session } = await started();
    await ctx.prisma.sessionMessage.createMany({
      data: [
        { sessionId: session.id, seq: 1, role: 'INTERVIEWER', content: 'Q?' },
        { sessionId: session.id, seq: 2, role: 'CANDIDATE', content: 'A.' },
        { sessionId: session.id, seq: 3, role: 'SYSTEM', content: 'Reconnected.' },
      ],
    });
    expect((await agent.post(START).expect(200)).body.turn).toBe('INTERVIEWER');
  });

  it('resumes a PAUSED session: clock restarts, banked time kept', async () => {
    const { agent, session } = await started();
    await ctx.prisma.interviewSession.update({
      where: { id: session.id },
      data: {
        status: 'PAUSED',
        activeSince: null,
        elapsedSeconds: 300,
        lastActivityAt: minutesAgo(12),
      },
    });

    const res = await agent.post(START).expect(200);
    expect(res.body).toMatchObject({ status: 'ACTIVE', timer: { running: true } });
    expect(res.body.timer.elapsedSeconds).toBeGreaterThanOrEqual(300);
    expect(res.body.timer.elapsedSeconds).toBeLessThanOrEqual(301);
    expect((await events(session.id)).map((e) => e.type)).toEqual(['RESUMED']);
  });

  it('an ACTIVE session left idle is paused as of the due time, so away time is not charged', async () => {
    const { agent, session } = await started();
    // Running for 20 min, last activity 15 min ago → should have paused 5 min ago (900 s used).
    await ctx.prisma.interviewSession.update({
      where: { id: session.id },
      data: { activeSince: minutesAgo(20), lastActivityAt: minutesAgo(15) },
    });

    const res = await agent.post(START).expect(200);
    expect(res.body.status).toBe('ACTIVE');
    expect(res.body.timer.elapsedSeconds).toBeGreaterThanOrEqual(899);
    expect(res.body.timer.elapsedSeconds).toBeLessThanOrEqual(901);
    const log = await events(session.id);
    expect(log.map((e) => e.type)).toEqual(['PAUSED', 'RESUMED']);
    expect(log[0]!.payload).toEqual({ reason: 'INACTIVITY' });
  });

  it('a session idle past the abandon timeout is ABANDONED and stays read-only', async () => {
    const { agent, session, application } = await started();
    const idle = CONFIG.abandonAfterInactiveSeconds / 60 + 1;
    await ctx.prisma.interviewSession.update({
      where: { id: session.id },
      data: {
        status: 'PAUSED',
        activeSince: null,
        elapsedSeconds: 400,
        lastActivityAt: minutesAgo(idle),
      },
    });

    const res = await agent.post(START).expect(200);
    expect(res.body).toMatchObject({
      id: session.id,
      status: 'ABANDONED',
      endReason: 'INACTIVITY',
      turn: null,
      timer: { elapsedSeconds: 400, running: false },
    });
    expect(res.body.endedAt).not.toBeNull();

    const again = await agent.post(START).expect(200);
    expect(again.body).toMatchObject({ id: session.id, status: 'ABANDONED' });
    expect(
      await ctx.prisma.interviewSession.count({ where: { applicationId: application.id } }),
    ).toBe(1);
  });

  it.each(['COMPLETED', 'TERMINATED'] as const)(
    'returns a %s session read-only',
    async (status) => {
      const { agent, session } = await started();
      await ctx.prisma.interviewSession.update({
        where: { id: session.id },
        data: {
          status,
          activeSince: null,
          elapsedSeconds: 1200,
          endedAt: new Date(),
          endReason: 'QUESTIONS_EXHAUSTED',
        },
      });
      const res = await agent.post(START).expect(200);
      expect(res.body).toMatchObject({
        status,
        turn: null,
        timer: { running: false, elapsedSeconds: 1200 },
      });
      expect(await events(session.id)).toEqual([]);
    },
  );
});

describe('POST /session/start: tenancy', () => {
  it('each candidate only ever reaches their own organisation’s session', async () => {
    const a = await started();
    const b = await started();
    expect(a.session.orgId).toBe(a.org.id);
    expect(b.session.orgId).toBe(b.org.id);
    await ctx.prisma.sessionMessage.create({
      data: { sessionId: a.session.id, seq: 1, role: 'INTERVIEWER', content: 'Only for A' },
    });

    const resB = await b.agent.post(START).expect(200);
    expect(resB.body.id).toBe(b.session.id);
    expect(JSON.stringify(resB.body)).not.toContain('Only for A');
  });
});

describe('OpenAPI', () => {
  it('documents the start route', async () => {
    const res = await request(ctx.app).get('/docs/openapi.json').expect(200);
    expect(res.body.paths['/api/v1/session/start']?.post).toBeDefined();
  });
});
