import { randomUUID } from 'node:crypto';

import { SESSION_CONNECTION_HEADER, sessionStateSchema } from '@aiinterviewer/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import { consentedCandidate } from '../../../test/candidate-helpers';
import { setupIntegration } from '../../../test/integration/setup';
import { LlmProviderError, type LlmRequest } from '../../llm/llm.types';
import { PROMPT_IDS } from '../../llm/prompts';

// F09-S11 — the candidate ends the interview early (POST /session/end), and an open tab learns
// that an interview has ended from its heartbeat.

const ctx = setupIntegration();
const START = '/api/v1/session/start';
const STREAM = '/api/v1/session/stream';
const MESSAGES = '/api/v1/session/messages';
const HEARTBEAT = '/api/v1/session/heartbeat';
const END = '/api/v1/session/end';

const CLOSING = 'Thank you for your time. The interview is now complete.';

function userText(req: LlmRequest): string {
  const last = req.messages.at(-1)!;
  return typeof last.content === 'string' ? last.content : '';
}

/** Opening and replies echo the turn type; the closing is a fixed text. */
function fakeInterviewer(req: LlmRequest) {
  const turn = /^Turn type: (\w+)$/m.exec(userText(req))![1];
  return { text: turn === 'WRAP_UP' ? CLOSING : `[${turn}] Demo question?` };
}

beforeEach(() => {
  ctx.llm.script(PROMPT_IDS.interviewerTurn, fakeInterviewer);
  ctx.llm.script(PROMPT_IDS.answerSignal, {
    toolInput: { kind: 'ANSWER', needsFollowUp: false, followUpFocus: null },
  });
});

const reasonOf = (res: request.Response) => res.body.error.details.reason;

/** A candidate whose interview has started and shown its first question. */
async function started(options: Parameters<typeof consentedCandidate>[1] = {}) {
  const c = await consentedCandidate(ctx, options);
  await c.agent.post(START).expect(200);
  await c.agent.get(STREAM).expect(200);
  const session = () =>
    ctx.prisma.interviewSession.findFirstOrThrow({
      where: { applicationId: c.application.id },
      include: { messages: { orderBy: { seq: 'asc' } }, events: true },
    });
  const end = (status = 200) => c.agent.post(END).expect(status);
  return { ...c, session, end };
}

const wrapUpTasks = () =>
  ctx.llm.calls
    .filter((r) => r.promptId === PROMPT_IDS.interviewerTurn)
    .map(userText)
    .filter((t) => /^Turn type: WRAP_UP$/m.test(t));

describe('POST /session/end', () => {
  it('writes a closing and completes the interview with CANDIDATE_ENDED', async () => {
    const c = await started();
    const state = sessionStateSchema.parse((await c.end()).body);

    expect(state).toMatchObject({
      status: 'COMPLETED',
      endReason: 'CANDIDATE_ENDED',
      turn: null,
      timer: { running: false },
    });
    expect(state.endedAt).not.toBeNull();
    expect(state.messages.at(-1)).toMatchObject({ role: 'INTERVIEWER', content: CLOSING });
    // The interviewer was told why it is closing.
    expect(wrapUpTasks()).toHaveLength(1);
    expect(wrapUpTasks()[0]).toContain('The candidate chose to end the interview now.');

    const row = await c.session();
    expect(row).toMatchObject({
      status: 'COMPLETED',
      endReason: 'CANDIDATE_ENDED',
      activeSince: null,
    });
    expect(row.messages.at(-1)).toMatchObject({ content: CLOSING, templateQuestionId: null });
  });

  it('the closing takes the place of a pending reply', async () => {
    const c = await started();
    await c.agent.post(MESSAGES).send({ content: 'My answer.' }).expect(201);
    const state = sessionStateSchema.parse((await c.end()).body);

    expect(state.messages.map((m) => m.role)).toEqual(['INTERVIEWER', 'CANDIDATE', 'INTERVIEWER']);
    expect(state.messages.at(-1)!.content).toBe(CLOSING);
    // No reply is pending any more, and nothing can be added.
    expect(reasonOf(await c.agent.get(STREAM).expect(409))).toBe('SESSION_ENDED');
    expect(
      reasonOf(await c.agent.post(MESSAGES).send({ content: 'One more thing.' }).expect(409)),
    ).toBe('SESSION_ENDED');
  });

  it('still ends the interview when the model cannot write the closing', async () => {
    const c = await started();
    ctx.llm.script(PROMPT_IDS.interviewerTurn, {
      error: new LlmProviderError('overloaded', 'busy', 529),
    });
    const state = sessionStateSchema.parse((await c.end()).body);

    expect(state).toMatchObject({ status: 'COMPLETED', endReason: 'CANDIDATE_ENDED' });
    expect(state.messages).toHaveLength(1); // only the opening
  });

  it('is idempotent: ending again returns the same final state and writes nothing', async () => {
    const c = await started();
    const first = sessionStateSchema.parse((await c.end()).body);
    const calls = ctx.llm.calls.length;
    const second = sessionStateSchema.parse((await c.end()).body);

    expect(ctx.llm.calls.length).toBe(calls);
    expect(second).toMatchObject({
      status: first.status,
      endReason: first.endReason,
      endedAt: first.endedAt,
      messages: first.messages,
    });
  });

  it('does not overwrite how an interview ended (questions exhausted first)', async () => {
    const c = await started({ sections: [1] });
    await c.agent.post(MESSAGES).send({ content: 'My only answer.' }).expect(201);
    await c.agent.get(STREAM).expect(200); // closing: all questions covered
    const state = sessionStateSchema.parse((await c.end()).body);
    expect(state).toMatchObject({ status: 'COMPLETED', endReason: 'QUESTIONS_EXHAUSTED' });
  });

  it('ends a PAUSED interview without charging the time away', async () => {
    const c = await started({ settings: { durationMinutes: 30 } });
    const { id } = await c.session();
    await ctx.prisma.interviewSession.update({
      where: { id },
      data: {
        status: 'PAUSED',
        activeSince: null,
        elapsedSeconds: 120,
        lastActivityAt: new Date(),
      },
    });
    const state = sessionStateSchema.parse((await c.end()).body);

    expect(state).toMatchObject({ status: 'COMPLETED', endReason: 'CANDIDATE_ENDED' });
    expect(state.timer.elapsedSeconds).toBeGreaterThanOrEqual(120);
    expect(state.timer.elapsedSeconds).toBeLessThan(130);
    expect((await c.session()).events.map((e) => e.type)).toContain('RESUMED');
  });

  it('an interview already abandoned for inactivity stays ABANDONED', async () => {
    const c = await started();
    const { id } = await c.session();
    const longAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await ctx.prisma.interviewSession.update({
      where: { id },
      data: { lastActivityAt: longAgo, activeSince: longAgo },
    });
    const state = sessionStateSchema.parse((await c.end()).body);
    expect(state).toMatchObject({ status: 'ABANDONED', endReason: 'INACTIVITY' });
    expect(wrapUpTasks()).toHaveLength(0);
  });

  it('only the tab holding the interview can end it', async () => {
    const c = await started();
    const other = request
      .agent(ctx.app)
      .set('cookie', c.cookie)
      .set(SESSION_CONNECTION_HEADER, randomUUID());
    expect((await other.post(START).expect(200)).body.openElsewhere).toBe(true);
    expect(reasonOf(await other.post(END).expect(409))).toBe('SESSION_OPEN_ELSEWHERE');
    expect((await c.session()).status).toBe('ACTIVE');
  });

  it('409 SESSION_NOT_STARTED before the interview was opened', async () => {
    const c = await consentedCandidate(ctx);
    expect(reasonOf(await c.agent.post(END).expect(409))).toBe('SESSION_NOT_STARTED');
  });

  it('needs the candidate cookie and the connection id header', async () => {
    const c = await started();
    await request(ctx.app).post(END).set(SESSION_CONNECTION_HEADER, randomUUID()).expect(401);
    await request(ctx.app).post(END).set('cookie', c.cookie).expect(400);
    expect((await c.session()).status).toBe('ACTIVE');
  });

  it("ends only the candidate's own interview (other tenants untouched)", async () => {
    const first = await started();
    const second = await started();
    await first.end();
    expect((await first.session()).status).toBe('COMPLETED');
    expect((await second.session()).status).toBe('ACTIVE');
    expect(second.org.id).not.toBe(first.org.id);
  });
});

describe('POST /session/heartbeat tells an open tab what changed', () => {
  it('409 SESSION_ENDED once the interview has ended, so the tab reloads', async () => {
    const c = await started();
    await c.agent.post(HEARTBEAT).expect(204);
    await c.end();
    expect(reasonOf(await c.agent.post(HEARTBEAT).expect(409))).toBe('SESSION_ENDED');
  });

  it('409 SESSION_NOT_ACTIVE once the interview is paused for inactivity (S12)', async () => {
    const c = await started();
    const { id } = await c.session();
    const idle = new Date(Date.now() - 11 * 60 * 1000);
    await ctx.prisma.interviewSession.update({
      where: { id },
      data: { lastActivityAt: idle, activeSince: idle },
    });
    // Applied lazily by the heartbeat itself (no timer sweep needed).
    expect(reasonOf(await c.agent.post(HEARTBEAT).expect(409))).toBe('SESSION_NOT_ACTIVE');
    const row = await c.session();
    expect(row.status).toBe('PAUSED');
    // Paused as of the due time: only the 10 active minutes count, not the wait after them.
    expect(row.elapsedSeconds).toBeGreaterThanOrEqual(600);
    expect(row.elapsedSeconds).toBeLessThan(610);
    expect(reasonOf(await c.agent.post(HEARTBEAT).expect(409))).toBe('SESSION_NOT_ACTIVE');
    // Continuing (start) resumes it; heartbeats are accepted again.
    expect((await c.agent.post(START).expect(200)).body.status).toBe('ACTIVE');
    await c.agent.post(HEARTBEAT).expect(204);
  });

  it('409 SESSION_ENDED when the inactivity reached the abandon time', async () => {
    const c = await started();
    const { id } = await c.session();
    const longAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await ctx.prisma.interviewSession.update({
      where: { id },
      data: { lastActivityAt: longAgo, activeSince: longAgo },
    });
    expect(reasonOf(await c.agent.post(HEARTBEAT).expect(409))).toBe('SESSION_ENDED');
    expect((await c.session()).status).toBe('ABANDONED');
  });
});
