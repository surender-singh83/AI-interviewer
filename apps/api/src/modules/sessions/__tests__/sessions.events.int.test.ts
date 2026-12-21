import { randomUUID } from 'node:crypto';

import { MAX_CLIENT_EVENTS_PER_SESSION, SESSION_CONNECTION_HEADER } from '@aiinterviewer/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import { consentedCandidate } from '../../../test/candidate-helpers';
import { setupIntegration } from '../../../test/integration/setup';
import { PROMPT_IDS } from '../../llm/prompts';

// F09-S13 — telemetry from the candidate's browser (POST /session/events): tab hidden / visible
// and paste, stored as SessionEvents for the recruiter report (F11). No content, ever.

const ctx = setupIntegration();
const START = '/api/v1/session/start';
const STREAM = '/api/v1/session/stream';
const MESSAGES = '/api/v1/session/messages';
const EVENTS = '/api/v1/session/events';
const END = '/api/v1/session/end';

beforeEach(() => {
  ctx.llm.script(PROMPT_IDS.interviewerTurn, { text: 'Hello. Demo question?' });
  ctx.llm.script(PROMPT_IDS.answerSignal, {
    toolInput: { kind: 'ANSWER', needsFollowUp: false, followUpFocus: null },
  });
});

const reasonOf = (res: request.Response) => res.body.error.details.reason;

async function started() {
  const c = await consentedCandidate(ctx);
  await c.agent.post(START).expect(200);
  const session = () =>
    ctx.prisma.interviewSession.findFirstOrThrow({
      where: { applicationId: c.application.id },
      include: { events: { orderBy: { createdAt: 'asc' } } },
    });
  const clientEvents = async () =>
    (await session()).events
      .filter((e) => ['TAB_HIDDEN', 'TAB_VISIBLE', 'PASTE'].includes(e.type))
      .map((e) => ({ type: e.type, payload: e.payload }));
  return { ...c, session, clientEvents };
}

describe('POST /session/events', () => {
  it('stores tab hidden / visible and paste events with their small payloads', async () => {
    const c = await started();
    await c.agent.post(EVENTS).send({ type: 'TAB_HIDDEN' }).expect(204);
    await c.agent.post(EVENTS).send({ type: 'TAB_VISIBLE', hiddenSeconds: 42 }).expect(204);
    await c.agent.post(EVENTS).send({ type: 'PASTE', chars: 380 }).expect(204);

    expect(await c.clientEvents()).toEqual([
      { type: 'TAB_HIDDEN', payload: {} },
      { type: 'TAB_VISIBLE', payload: { hiddenSeconds: 42 } },
      { type: 'PASTE', payload: { chars: 380 } },
    ]);
  });

  it('is not candidate activity (the inactivity clock is untouched)', async () => {
    const c = await started();
    const before = (await c.session()).lastActivityAt;
    await c.agent.post(EVENTS).send({ type: 'PASTE', chars: 10 }).expect(204);
    expect((await c.session()).lastActivityAt).toEqual(before);
  });

  it.each([
    [{ type: 'RECONNECT' }, 'server-only types'],
    [{ type: 'TIME_WARNING', minutesLeft: 5 }, 'server-only types'],
    [{ type: 'PASTE', chars: 12, text: 'pasted words' }, 'pasted text'],
    [{ type: 'PASTE', chars: 0 }, 'an empty paste'],
    [{ type: 'TAB_VISIBLE', hiddenSeconds: -1 }, 'a negative duration'],
    [{ type: 'TAB_HIDDEN', note: 'x' }, 'extra fields'],
  ] as [Record<string, unknown>, string][])('rejects %j (%s) with 400', async (body) => {
    const c = await started();
    await c.agent.post(EVENTS).send(body).expect(400);
    expect(await c.clientEvents()).toEqual([]);
  });

  it('a tab that does not hold the interview gets 409 and nothing is stored', async () => {
    const c = await started();
    const other = request
      .agent(ctx.app)
      .set('cookie', c.cookie)
      .set(SESSION_CONNECTION_HEADER, randomUUID());
    expect((await other.post(START).expect(200)).body.openElsewhere).toBe(true);
    expect(reasonOf(await other.post(EVENTS).send({ type: 'TAB_HIDDEN' }).expect(409))).toBe(
      'SESSION_OPEN_ELSEWHERE',
    );
    expect(await c.clientEvents()).toEqual([]);
  });

  it('409 SESSION_ENDED once the interview has ended', async () => {
    const c = await started();
    await c.agent.get(STREAM).expect(200);
    await c.agent.post(MESSAGES).send({ content: 'An answer.' }).expect(201);
    await c.agent.post(END).expect(200);
    expect(reasonOf(await c.agent.post(EVENTS).send({ type: 'TAB_HIDDEN' }).expect(409))).toBe(
      'SESSION_ENDED',
    );
  });

  it('409 SESSION_NOT_STARTED before the interview was opened', async () => {
    const c = await consentedCandidate(ctx);
    expect(reasonOf(await c.agent.post(EVENTS).send({ type: 'TAB_HIDDEN' }).expect(409))).toBe(
      'SESSION_NOT_STARTED',
    );
  });

  it('stops storing at the per-session cap but keeps answering 204', async () => {
    const c = await started();
    const { id } = await c.session();
    await ctx.prisma.sessionEvent.createMany({
      data: Array.from({ length: MAX_CLIENT_EVENTS_PER_SESSION }, () => ({
        sessionId: id,
        type: 'TAB_HIDDEN' as const,
      })),
    });
    await c.agent.post(EVENTS).send({ type: 'PASTE', chars: 5 }).expect(204);
    expect((await c.clientEvents()).length).toBe(MAX_CLIENT_EVENTS_PER_SESSION);
  });

  it('needs the candidate cookie and the connection id header', async () => {
    const c = await started();
    await request(ctx.app)
      .post(EVENTS)
      .set(SESSION_CONNECTION_HEADER, randomUUID())
      .send({ type: 'TAB_HIDDEN' })
      .expect(401);
    await request(ctx.app)
      .post(EVENTS)
      .set('cookie', c.cookie)
      .send({ type: 'TAB_HIDDEN' })
      .expect(400);
  });

  it("stores events only on the candidate's own interview (tenants isolated)", async () => {
    const first = await started();
    const second = await started();
    await first.agent.post(EVENTS).send({ type: 'TAB_HIDDEN' }).expect(204);
    expect(await first.clientEvents()).toHaveLength(1);
    expect(await second.clientEvents()).toEqual([]);
    expect(second.org.id).not.toBe(first.org.id);
  });
});
