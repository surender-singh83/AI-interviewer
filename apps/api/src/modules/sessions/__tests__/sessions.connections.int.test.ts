import { randomUUID } from 'node:crypto';

import { SESSION_CONNECTION_HEADER, sessionStateSchema } from '@aiinterviewer/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import { consentedCandidate } from '../../../test/candidate-helpers';
import { setupIntegration } from '../../../test/integration/setup';
import { PROMPT_IDS } from '../../llm/prompts';
import { createRedisSessionConnections } from '../sessions.connections';

// F09-S8 — one browser tab at a time holds a live interview (Redis lease); a second tab gets a
// read-only state until the first one's hold lapses or the candidate takes over.

const ctx = setupIntegration();
const START = '/api/v1/session/start';
const STREAM = '/api/v1/session/stream';
const MESSAGES = '/api/v1/session/messages';
const HEARTBEAT = '/api/v1/session/heartbeat';

beforeEach(() => {
  ctx.llm.script(PROMPT_IDS.interviewerTurn, { text: 'Hello. Demo question?' });
  ctx.llm.script(PROMPT_IDS.answerSignal, {
    toolInput: { kind: 'ANSWER', needsFollowUp: false, followUpFocus: null },
  });
});

/** Tab A = the helper's agent; `tab()` opens another tab of the same candidate. */
async function candidate(options: Parameters<typeof consentedCandidate>[1] = {}) {
  const c = await consentedCandidate(ctx, options);
  const tab = () =>
    request.agent(ctx.app).set('cookie', c.cookie).set(SESSION_CONNECTION_HEADER, randomUUID());
  const session = () =>
    ctx.prisma.interviewSession.findFirstOrThrow({
      where: { applicationId: c.application.id },
      include: { messages: true, events: true },
    });
  return { ...c, tabA: c.agent, tab, session };
}

const reasonOf = (res: request.Response) => res.body.error.details.reason;

describe('Redis lease (createRedisSessionConnections)', () => {
  it('a free lease is taken, renewed by its holder, refused to others, moved by take-over', async () => {
    const leases = createRedisSessionConnections(ctx.redis, 60_000);
    const session = randomUUID();
    const [a, b] = [randomUUID(), randomUUID()];
    expect(await leases.claim(session, a)).toBe(true);
    expect(await leases.claim(session, a)).toBe(true);
    expect(await leases.claim(session, b)).toBe(false);
    expect(await leases.claim(session, b, { takeOver: true })).toBe(true);
    expect(await leases.claim(session, a)).toBe(false);
    // Leases are per session.
    expect(await leases.claim(randomUUID(), a)).toBe(true);
  });

  it('lapses after the TTL, so another tab can take it without a take-over', async () => {
    const leases = createRedisSessionConnections(ctx.redis, 200);
    const session = randomUUID();
    expect(await leases.claim(session, 'tab-a')).toBe(true);
    expect(await leases.claim(session, 'tab-b')).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await leases.claim(session, 'tab-b')).toBe(true);
  });
});

describe('second tab (S8 check)', () => {
  it('gets the read-only state; it cannot answer, stream or heartbeat', async () => {
    const c = await candidate();
    const a = sessionStateSchema.parse((await c.tabA.post(START).expect(200)).body);
    expect(a.openElsewhere).toBe(false);
    await c.tabA.get(STREAM).expect(200); // opening
    const eventsBefore = (await c.session()).events.length;

    const tabB = c.tab();
    const b = sessionStateSchema.parse((await tabB.post(START).expect(200)).body);
    expect(b).toMatchObject({ openElsewhere: true, status: 'ACTIVE', turn: 'CANDIDATE' });
    expect(b.messages.map((m) => m.content)).toEqual(['Hello. Demo question?']); // can read
    // A read-only open changes nothing: no RECONNECT event, no resume.
    expect((await c.session()).events).toHaveLength(eventsBefore);

    expect(reasonOf(await tabB.post(MESSAGES).send({ content: 'From tab B' }).expect(409))).toBe(
      'SESSION_OPEN_ELSEWHERE',
    );
    expect(reasonOf(await tabB.get(STREAM).expect(409))).toBe('SESSION_OPEN_ELSEWHERE');
    expect(reasonOf(await tabB.post(HEARTBEAT).expect(409))).toBe('SESSION_OPEN_ELSEWHERE');
    expect((await c.session()).messages).toHaveLength(1);

    // Tab A carries on as normal.
    await c.tabA.post(HEARTBEAT).expect(204);
    await c.tabA.post(MESSAGES).send({ content: 'From tab A' }).expect(201);
  });

  it('take-over moves the interview to the new tab; the old one becomes read-only', async () => {
    const c = await candidate();
    await c.tabA.post(START).expect(200);
    await c.tabA.get(STREAM).expect(200);

    const tabB = c.tab();
    const b = (await tabB.post(START).send({ takeOver: true }).expect(200)).body;
    expect(b.openElsewhere).toBe(false);
    await tabB.post(MESSAGES).send({ content: 'Answer from tab B' }).expect(201);

    expect(reasonOf(await c.tabA.post(HEARTBEAT).expect(409))).toBe('SESSION_OPEN_ELSEWHERE');
    expect(reasonOf(await c.tabA.get(STREAM).expect(409))).toBe('SESSION_OPEN_ELSEWHERE');
    expect((await c.tabA.post(START).expect(200)).body.openElsewhere).toBe(true);
    await tabB.get(STREAM).expect(200);
  });

  it('a refresh of the same tab keeps it the holder', async () => {
    const c = await candidate();
    await c.tabA.post(START).expect(200);
    expect((await c.tabA.post(START).expect(200)).body.openElsewhere).toBe(false);
    expect((await c.session()).events.map((e) => e.type)).toEqual(['RECONNECT']);
  });

  it('once the first tab is gone (hold lapsed), another tab takes over by just opening', async () => {
    const c = await candidate();
    await c.tabA.post(START).expect(200);
    await ctx.redis.flushdb(); // as if tab A's lease had expired
    const tabB = c.tab();
    expect((await tabB.post(START).expect(200)).body.openElsewhere).toBe(false);
    expect(reasonOf(await c.tabA.post(HEARTBEAT).expect(409))).toBe('SESSION_OPEN_ELSEWHERE');
  });

  it('two tabs starting a new interview at once: exactly one holds it', async () => {
    const c = await candidate();
    const tabB = c.tab();
    const [a, b] = await Promise.all([c.tabA.post(START), tabB.post(START)]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect([a.body.openElsewhere, b.body.openElsewhere].sort()).toEqual([false, true]);
    expect(await ctx.prisma.interviewSession.count()).toBe(1);
  });

  it('a finished interview is readable from any tab (nothing to hold)', async () => {
    const c = await candidate({ sections: [1] });
    await c.tabA.post(START).expect(200);
    await c.tabA.get(STREAM).expect(200);
    await c.tabA.post(MESSAGES).send({ content: 'My only answer.' }).expect(201);
    await c.tabA.get(STREAM).expect(200); // closing
    expect((await c.session()).status).toBe('COMPLETED');

    const b = (await c.tab().post(START).expect(200)).body;
    expect(b).toMatchObject({ status: 'COMPLETED', openElsewhere: false });
  });

  it("one candidate's tabs never affect another candidate's interview", async () => {
    const first = await candidate();
    const second = await candidate();
    await first.tabA.post(START).expect(200);
    await first.tab().post(START).expect(200); // read-only for the first candidate
    expect((await second.tabA.post(START).expect(200)).body.openElsewhere).toBe(false);
  });
});

describe('connection id header', () => {
  it('is required on every live-interview route', async () => {
    const c = await candidate();
    const bare = request.agent(ctx.app).set('cookie', c.cookie);
    for (const res of [
      await bare.post(START),
      await bare.get(STREAM),
      await bare.post(MESSAGES).send({ content: 'Hi' }),
      await bare.post(HEARTBEAT),
    ]) {
      expect(res.status).toBe(400);
      expect(res.body.error.details).toEqual([
        expect.objectContaining({ location: 'headers', path: SESSION_CONNECTION_HEADER }),
      ]);
    }
    const bad = await bare.post(START).set(SESSION_CONNECTION_HEADER, 'not-a-uuid');
    expect(bad.status).toBe(400);
  });

  it('the candidate cookie is still checked first (401 without it)', async () => {
    await request(ctx.app).post(START).set(SESSION_CONNECTION_HEADER, randomUUID()).expect(401);
  });
});
