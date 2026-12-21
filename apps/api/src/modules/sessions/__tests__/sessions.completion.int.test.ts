import { beforeEach, describe, expect, it } from 'vitest';

import { consentedCandidate } from '../../../test/candidate-helpers';
import { setupIntegration } from '../../../test/integration/setup';
import { PROMPT_IDS } from '../../llm/prompts';

// F09-S14 — when an interview completes, its application becomes COMPLETED (same transaction)
// and its evaluation (F10) is queued; a failed queueing is retried by the timer job (outbox).

const ctx = setupIntegration();
const START = '/api/v1/session/start';
const STREAM = '/api/v1/session/stream';
const MESSAGES = '/api/v1/session/messages';
const END = '/api/v1/session/end';

beforeEach(() => {
  ctx.llm.script(PROMPT_IDS.interviewerTurn, { text: 'Thank you. Demo question?' });
  ctx.llm.script(PROMPT_IDS.answerSignal, {
    toolInput: { kind: 'ANSWER', needsFollowUp: false, followUpFocus: null },
  });
});

async function started(options: Parameters<typeof consentedCandidate>[1] = {}) {
  const c = await consentedCandidate(ctx, options);
  await c.agent.post(START).expect(200);
  await c.agent.get(STREAM).expect(200);
  const session = () =>
    ctx.prisma.interviewSession.findFirstOrThrow({ where: { applicationId: c.application.id } });
  const appRow = () =>
    ctx.prisma.application.findUniqueOrThrow({ where: { id: c.application.id } });
  return { ...c, session, appRow };
}

describe('completion hook', () => {
  it('questions exhausted: application COMPLETED and the evaluation queued (ids only)', async () => {
    const c = await started({ sections: [1] });
    expect((await c.appRow()).status).toBe('IN_PROGRESS');
    await c.agent.post(MESSAGES).send({ content: 'My only answer.' }).expect(201);
    await c.agent.get(STREAM).expect(200); // closing

    const s = await c.session();
    expect(s).toMatchObject({ status: 'COMPLETED', endReason: 'QUESTIONS_EXHAUSTED' });
    expect((await c.appRow()).status).toBe('COMPLETED');
    expect(ctx.evaluationQueue.jobs).toEqual([{ orgId: c.org.id, sessionId: s.id }]);
    expect(s.evaluationQueuedAt).not.toBeNull();
  });

  it('candidate ends the interview: the same', async () => {
    const c = await started();
    await c.agent.post(END).expect(200);
    const s = await c.session();
    expect((await c.appRow()).status).toBe('COMPLETED');
    expect(ctx.evaluationQueue.jobs).toEqual([{ orgId: c.org.id, sessionId: s.id }]);
  });

  it('candidate ends it and the model cannot write a closing: still queued', async () => {
    const c = await started();
    ctx.llm.script(PROMPT_IDS.interviewerTurn, { error: new Error('down') as never });
    await c.agent.post(END).expect(200);
    expect((await c.appRow()).status).toBe('COMPLETED');
    expect(ctx.evaluationQueue.jobs).toHaveLength(1);
  });

  it('time up (timer job): application COMPLETED and the evaluation queued', async () => {
    const c = await started({ settings: { durationMinutes: 10 } });
    const { id } = await c.session();
    await ctx.prisma.interviewSession.update({
      where: { id },
      data: { elapsedSeconds: 10 * 60 + 60, activeSince: new Date(), lastActivityAt: new Date() },
    });
    await ctx.runSessionTimers();

    expect(await c.session()).toMatchObject({ status: 'COMPLETED', endReason: 'TIME_UP' });
    expect((await c.appRow()).status).toBe('COMPLETED');
    expect(ctx.evaluationQueue.jobs).toEqual([{ orgId: c.org.id, sessionId: id }]);
  });

  it('queue down: the candidate is unaffected and the timer job queues it later', async () => {
    const c = await started();
    ctx.evaluationQueue.failNextEnqueues(1);
    const res = await c.agent.post(END).expect(200);
    expect(res.body.status).toBe('COMPLETED');
    expect((await c.appRow()).status).toBe('COMPLETED');
    expect(ctx.evaluationQueue.jobs).toEqual([]);
    expect((await c.session()).evaluationQueuedAt).toBeNull();

    await ctx.runSessionTimers();
    const s = await c.session();
    expect(ctx.evaluationQueue.jobs).toEqual([{ orgId: c.org.id, sessionId: s.id }]);
    expect(s.evaluationQueuedAt).not.toBeNull();

    // Already queued: nothing more on the next run.
    await ctx.runSessionTimers();
    expect(ctx.evaluationQueue.jobs).toHaveLength(1);
  });

  it('pending evaluations of several organizations are each queued in their own tenant', async () => {
    const a = await started();
    const b = await started();
    ctx.evaluationQueue.failNextEnqueues(2);
    await a.agent.post(END).expect(200);
    await b.agent.post(END).expect(200);
    await ctx.runSessionTimers();
    const queued = ctx.evaluationQueue.jobs.map((j) => j.orgId).sort();
    expect(queued).toEqual([a.org.id, b.org.id].sort());
  });

  it('a status a person already set is not overwritten (time up after a decision)', async () => {
    const c = await started({ settings: { durationMinutes: 10 } });
    const { id } = await c.session();
    // A recruiter decided while the interview was open; the timer job then closes it.
    await ctx.prisma.application.update({
      where: { id: c.application.id },
      data: { status: 'REJECTED' },
    });
    await ctx.prisma.interviewSession.update({
      where: { id },
      data: { elapsedSeconds: 10 * 60 + 60, activeSince: new Date(), lastActivityAt: new Date() },
    });
    await ctx.runSessionTimers();
    expect((await c.session()).status).toBe('COMPLETED');
    expect((await c.appRow()).status).toBe('REJECTED');
  });

  it('an abandoned interview is not queued and its application stays IN_PROGRESS', async () => {
    const c = await started();
    const { id } = await c.session();
    const longAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await ctx.prisma.interviewSession.update({
      where: { id },
      data: { lastActivityAt: longAgo, activeSince: longAgo },
    });
    await ctx.runSessionTimers();
    expect((await c.session()).status).toBe('ABANDONED');
    expect((await c.appRow()).status).toBe('IN_PROGRESS');
    expect(ctx.evaluationQueue.jobs).toEqual([]);
  });

  it('ending twice queues once', async () => {
    const c = await started();
    await c.agent.post(END).expect(200);
    await c.agent.post(END).expect(200);
    expect(ctx.evaluationQueue.jobs).toHaveLength(1);
  });
});
