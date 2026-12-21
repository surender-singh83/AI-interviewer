import { createServer, get, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { sessionStateSchema } from '@aiinterviewer/shared';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { consentedCandidate } from '../../../test/candidate-helpers';
import { setupIntegration } from '../../../test/integration/setup';
import { LlmProviderError, type LlmRequest, type LlmStreamEvent } from '../../llm/llm.types';
import { PROMPT_IDS } from '../../llm/prompts';
import { REPLY_FAILED_MESSAGE } from '../sessions.controller';

// F09-S6 — the interviewer's reply served as Server-Sent Events (GET /session/stream).

const ctx = setupIntegration();
const START = '/api/v1/session/start';
const MESSAGES = '/api/v1/session/messages';
const STREAM = '/api/v1/session/stream';

interface SseEvent {
  event: string;
  data: Record<string, unknown>;
}

function parseSse(text: string): SseEvent[] {
  return text
    .split('\n\n')
    .filter(Boolean)
    .map((block) => {
      const lines = block.split('\n');
      const event = lines.find((l) => l.startsWith('event: '))?.slice(7) ?? 'message';
      const data = lines.find((l) => l.startsWith('data: '))!.slice(6);
      return { event, data: JSON.parse(data) as Record<string, unknown> };
    });
}

beforeEach(() => {
  ctx.llm.script(PROMPT_IDS.interviewerTurn, {
    text: 'Welcome to the interview. Tell me about a recent project.',
  });
  ctx.llm.script(PROMPT_IDS.answerSignal, {
    toolInput: { kind: 'ANSWER', needsFollowUp: false, followUpFocus: null },
  });
});

// Some tests take over the fake provider's stream; always hand it back.
let restoreStream: (() => void) | null = null;
afterEach(() => {
  restoreStream?.();
  restoreStream = null;
});

/**
 * Lets the interviewer write its first chunk, then holds the rest until `release()`.
 * `failAfterFirst` throws a provider error instead of finishing. `finished` settles when the
 * provider stream has been closed, by completion, failure or the client going away.
 */
function holdInterviewer({ failAfterFirst = false } = {}) {
  const original = ctx.llm.stream;
  let release!: () => void;
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const finished = new Promise<void>((resolve) => (finish = resolve));
  ctx.llm.stream = async function* (req: LlmRequest): AsyncGenerator<LlmStreamEvent> {
    if (req.promptId !== PROMPT_IDS.interviewerTurn) {
      yield* original.call(ctx.llm, req);
      return;
    }
    try {
      let first = true;
      for await (const event of original.call(ctx.llm, req)) {
        yield event;
        if (first && event.type === 'text') {
          first = false;
          await gate;
          if (failAfterFirst) throw new LlmProviderError('overloaded', 'Overloaded');
        }
      }
    } finally {
      finish();
    }
  };
  restoreStream = () => {
    ctx.llm.stream = original;
  };
  return { release, finished };
}

async function started() {
  const c = await consentedCandidate(ctx);
  await c.agent.post(START).expect(200);
  const interviewerMessages = async () =>
    ctx.prisma.sessionMessage.count({
      where: { session: { applicationId: c.application.id }, role: 'INTERVIEWER' },
    });
  return { ...c, interviewerMessages };
}

async function listen(): Promise<{ server: Server; port: number }> {
  const server = createServer(ctx.app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, port: (server.address() as AddressInfo).port };
}

describe('GET /session/stream (S6)', () => {
  it('streams the opening as text events, then the saved state, then end', async () => {
    const t = await started();
    const res = await t.agent.get(STREAM).expect(200);
    expect(res.headers['content-type']).toMatch(/^text\/event-stream/);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-accel-buffering']).toBe('no');

    const events = parseSse(res.text);
    const texts = events.filter((e) => e.event === 'message' && e.data.type === 'text');
    expect(texts.length).toBeGreaterThan(1);
    const done = events.find((e) => e.data.type === 'done')!;
    expect(events.at(-1)).toEqual({ event: 'end', data: {} });
    expect(events.at(-2)).toBe(done);

    const state = sessionStateSchema.parse(done.data.state);
    const reply = texts.map((e) => e.data.text).join('');
    expect(state.turn).toBe('CANDIDATE');
    expect(state.messages).toEqual([
      expect.objectContaining({ seq: 1, role: 'INTERVIEWER', content: reply.trim() }),
    ]);
    expect(await t.interviewerMessages()).toBe(1);
  });

  it('streams the reply to an answer', async () => {
    const t = await started();
    await t.agent.get(STREAM).expect(200);
    await t.agent.post(MESSAGES).send({ content: 'A demo answer.' }).expect(201);
    ctx.llm.script(PROMPT_IDS.interviewerTurn, { text: 'Thanks. Next question?' });

    const events = parseSse((await t.agent.get(STREAM).expect(200)).text);
    const state = sessionStateSchema.parse(events.find((e) => e.data.type === 'done')!.data.state);
    expect(state.messages.map((m) => m.role)).toEqual(['INTERVIEWER', 'CANDIDATE', 'INTERVIEWER']);
    expect(state.messages.at(-1)!.content).toBe('Thanks. Next question?');
    expect(state.progress.questionNumber).toBe(2);
  });

  it('tokens arrive incrementally (S6 check)', async () => {
    const t = await started();
    const held = holdInterviewer();
    const received: string[] = [];

    // The model is held after its first chunk until the client has seen that chunk, so this only
    // completes if the server sends tokens as they are produced rather than buffering the reply.
    const res = await t.agent
      .get(STREAM)
      .buffer(true)
      .parse((stream, callback) => {
        let body = '';
        stream.setEncoding('utf8');
        stream.on('data', (chunk: string) => {
          received.push(chunk);
          body += chunk;
          if (body.includes('"type":"text"')) held.release();
        });
        stream.on('end', () => callback(null, body));
      })
      .expect(200);

    expect(received[0]).toContain('"type":"text"');
    expect(received[0]).not.toContain('"type":"done"');
    expect(received.length).toBeGreaterThan(1);
    const events = parseSse(res.body as string);
    expect(events.at(-1)?.event).toBe('end');
    expect(events.some((e) => e.data.type === 'done')).toBe(true);
  });

  it('a client that disconnects mid-reply stores nothing; the reply can be requested again', async () => {
    const t = await started();
    const held = holdInterviewer();
    const { server, port } = await listen();
    try {
      const serverClosed = new Promise<void>((resolve) =>
        server.on('request', (_req, res) => res.on('close', () => resolve())),
      );
      await new Promise<void>((resolve, reject) => {
        const req = get(
          {
            port,
            path: STREAM,
            headers: { cookie: t.cookie, 'x-interview-connection': t.connectionId },
          },
          (res) => {
            expect(res.statusCode).toBe(200);
            res.setEncoding('utf8');
            res.once('data', () => {
              req.destroy();
              resolve();
            });
          },
        );
        req.on('error', (err) => (req.destroyed ? undefined : reject(err)));
      });
      await serverClosed;
      held.release();
      await held.finished;
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }

    expect(await t.interviewerMessages()).toBe(0);
    restoreStream?.();
    const events = parseSse((await t.agent.get(STREAM).expect(200)).text);
    expect(events.at(-1)?.event).toBe('end');
    expect(await t.interviewerMessages()).toBe(1);
  });

  describe('errors before the first token are normal JSON errors', () => {
    it('401 without a candidate session', async () => {
      await request(ctx.app).get(STREAM).expect(401);
    });

    it('409 SESSION_NOT_STARTED before start', async () => {
      const c = await consentedCandidate(ctx);
      const res = await c.agent.get(STREAM).expect(409);
      expect(res.body.error.details).toEqual({ reason: 'SESSION_NOT_STARTED' });
    });

    it("409 REPLY_NOT_PENDING when it is the candidate's turn", async () => {
      const t = await started();
      await t.agent.get(STREAM).expect(200);
      const res = await t.agent.get(STREAM).expect(409);
      expect(res.headers['content-type']).toMatch(/application\/json/);
      expect(res.body.error).toMatchObject({
        code: 'CONFLICT',
        details: { reason: 'REPLY_NOT_PENDING' },
      });
      expect(await t.interviewerMessages()).toBe(1);
    });

    it('503 when the model fails before writing anything; a retry works', async () => {
      const t = await started();
      ctx.llm.script(PROMPT_IDS.interviewerTurn, {
        error: new LlmProviderError('overloaded', 'Overloaded'),
      });
      const res = await t.agent.get(STREAM).expect(503);
      expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
      expect(await t.interviewerMessages()).toBe(0);

      ctx.llm.script(PROMPT_IDS.interviewerTurn, { text: 'Hello again.' });
      await t.agent.get(STREAM).expect(200);
      expect(await t.interviewerMessages()).toBe(1);
    });

    it('503 for an empty reply', async () => {
      const t = await started();
      ctx.llm.script(PROMPT_IDS.interviewerTurn, { text: '' });
      await t.agent.get(STREAM).expect(503);
      expect(await t.interviewerMessages()).toBe(0);
    });
  });

  it('a failure after streaming began is an error event with a safe message', async () => {
    const t = await started();
    const held = holdInterviewer({ failAfterFirst: true });
    held.release();
    const res = await t.agent.get(STREAM).expect(200);
    const events = parseSse(res.text);
    expect(events[0]?.data.type).toBe('text');
    const error = events.at(-1)!;
    expect(error.event).toBe('error');
    expect(error.data).toEqual({
      code: 'SERVICE_UNAVAILABLE',
      message: REPLY_FAILED_MESSAGE,
      requestId: res.headers['x-request-id'],
    });
    expect(res.text).not.toContain('Overloaded');
    expect(events.some((e) => e.data.type === 'done')).toBe(false);
    expect(await t.interviewerMessages()).toBe(0);
  });

  it('two tabs streaming at once store one reply; the other gets a conflict', async () => {
    const t = await started();
    const held = holdInterviewer();
    const first = t.agent.get(STREAM).then((r) => r);
    const second = t.agent.get(STREAM).then((r) => r);
    // Both requests pass the checks and start writing before either can save.
    await new Promise((resolve) => setTimeout(resolve, 200));
    held.release();
    const results = await Promise.all([first, second]);

    expect(await t.interviewerMessages()).toBe(1);
    const outcomes = results.map((r) => {
      if (r.status === 409) return 'json-conflict';
      const last = parseSse(r.text).at(-1)!;
      if (last.event === 'end') return 'saved';
      expect(last.data).toMatchObject({
        code: 'CONFLICT',
        details: { reason: 'REPLY_NOT_PENDING' },
      });
      return 'stream-conflict';
    });
    expect(outcomes.filter((o) => o === 'saved')).toHaveLength(1);
  });

  it("cannot reach another organisation's session (cross-tenant)", async () => {
    const mine = await started();
    const other = await consentedCandidate(ctx);
    // The other candidate has not started: their cookie only ever addresses their own session.
    const res = await other.agent.get(STREAM).expect(409);
    expect(res.body.error.details).toEqual({ reason: 'SESSION_NOT_STARTED' });
    expect(mine.org.id).not.toBe(other.org.id);
    expect(await mine.interviewerMessages()).toBe(0);
    expect(ctx.llm.calls).toHaveLength(0);
  });

  it('is documented in OpenAPI', async () => {
    const res = await request(ctx.app).get('/docs/openapi.json').expect(200);
    expect(res.body.paths['/api/v1/session/stream']?.get?.responses['200'].content).toHaveProperty(
      'text/event-stream',
    );
  });
});
