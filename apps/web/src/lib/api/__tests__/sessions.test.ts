import type { SessionState } from '@aiinterviewer/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../errors';
import {
  endInterviewSession,
  recordInterviewEvent,
  sendInterviewHeartbeat,
  startInterviewSession,
  streamInterviewReply,
  submitInterviewAnswer,
  type ReplyEvent,
} from '../sessions';
import { readSse } from '../sse';

// F09-S10 — the live-interview API client: tab header on every call, SSE reply stream.

const TAB = '0b5f7c9e-2a4d-4c1b-9e8f-1a2b3c4d5e6f';

const state: SessionState = {
  id: '6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f',
  status: 'ACTIVE',
  endReason: null,
  startedAt: '2026-12-14T10:00:00.000Z',
  endedAt: null,
  turn: 'CANDIDATE',
  progress: {
    questionNumber: 1,
    questionCount: 3,
    sectionNumber: 1,
    sectionCount: 2,
    sectionTitle: 'Section 1',
  },
  timer: {
    durationSeconds: 1800,
    elapsedSeconds: 5,
    remainingSeconds: 1795,
    running: true,
    serverNow: '2026-12-14T10:00:05.000Z',
  },
  messages: [
    { seq: 1, role: 'INTERVIEWER', content: 'Hello!', createdAt: '2026-12-14T10:00:04.000Z' },
  ],
  openElsewhere: false,
};

/** A streamed body delivered in the given chunks. */
function body(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(encoder.encode(c));
      controller.close();
    },
  });
}

const sse = (chunks: string[], status = 200) =>
  new Response(body(chunks), { status, headers: { 'Content-Type': 'text/event-stream' } });

function mockFetch(impl: (url: string, init?: RequestInit) => Promise<Response>) {
  const fn = vi.fn<typeof fetch>((url, init) => impl(String(url), init));
  vi.stubGlobal('fetch', fn);
  return fn;
}

async function collect(stream: AsyncGenerator<ReplyEvent>) {
  const events: ReplyEvent[] = [];
  for await (const e of stream) events.push(e);
  return events;
}

async function failure(stream: AsyncGenerator<ReplyEvent>): Promise<ApiError> {
  try {
    await collect(stream);
  } catch (err) {
    if (err instanceof ApiError) return err;
    throw err;
  }
  throw new Error('expected the stream to fail');
}

beforeEach(() => vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://api.test'));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('readSse', () => {
  it('parses events split across chunks, CRLF, comments and multi-line data', async () => {
    const events = [];
    for await (const e of readSse(
      body(['data: {"a"', ':1}\n\n: keep-alive\r\n\r\nevent: end\r\ndata: x\r\ndata: y\r\n\r\n']),
    )) {
      events.push(e);
    }
    expect(events).toEqual([
      { event: 'message', data: '{"a":1}' },
      { event: 'end', data: 'x\ny' },
    ]);
  });

  it('drops an unfinished event at the end of the stream', async () => {
    const events = [];
    for await (const e of readSse(body(['data: 1\n\ndata: 2']))) events.push(e);
    expect(events).toEqual([{ event: 'message', data: '1' }]);
  });
});

describe('JSON calls', () => {
  it('start, answer, heartbeat and end name this tab and never try a staff refresh', async () => {
    const fetchFn = mockFetch(async (url) =>
      url.endsWith('/heartbeat')
        ? new Response(null, { status: 204 })
        : new Response(JSON.stringify(state), { status: url.endsWith('/messages') ? 201 : 200 }),
    );
    await startInterviewSession(TAB, true);
    await submitInterviewAnswer(TAB, 'My answer');
    await sendInterviewHeartbeat(TAB);
    await endInterviewSession(TAB);

    const calls = fetchFn.mock.calls.map(([url, init]) => ({
      url: String(url),
      tab: new Headers(init?.headers).get('x-interview-connection'),
      body: init?.body,
    }));
    expect(calls).toEqual([
      { url: 'http://api.test/api/v1/session/start', tab: TAB, body: '{"takeOver":true}' },
      { url: 'http://api.test/api/v1/session/messages', tab: TAB, body: '{"content":"My answer"}' },
      { url: 'http://api.test/api/v1/session/heartbeat', tab: TAB, body: undefined },
      { url: 'http://api.test/api/v1/session/end', tab: TAB, body: undefined },
    ]);
    expect(fetchFn.mock.calls.at(-1)?.[1]?.method).toBe('POST');
  });
});

describe('recordInterviewEvent (S13)', () => {
  it('posts the event with the tab header and keepalive', async () => {
    const fetchFn = mockFetch(async () => new Response(null, { status: 204 }));
    expect(await recordInterviewEvent(TAB, { type: 'PASTE', chars: 12 })).toBe(true);
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(String(url)).toBe('http://api.test/api/v1/session/events');
    expect(init).toMatchObject({ method: 'POST', keepalive: true, credentials: 'include' });
    expect(new Headers(init?.headers).get('x-interview-connection')).toBe(TAB);
    expect(init?.body).toBe('{"type":"PASTE","chars":12}');
  });

  it('never throws: refused or offline is just false', async () => {
    mockFetch(async () => new Response(null, { status: 409 }));
    expect(await recordInterviewEvent(TAB, { type: 'TAB_HIDDEN' })).toBe(false);
    mockFetch(async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(await recordInterviewEvent(TAB, { type: 'TAB_HIDDEN' })).toBe(false);
  });
});

describe('streamInterviewReply', () => {
  it('yields text as it arrives, then the saved state', async () => {
    const fetchFn = mockFetch(async () =>
      sse([
        'data: {"type":"text","text":"Hel"}\n\n',
        'data: {"type":"text","text":"lo"}\n\ndata: {"type":"done",',
        `"state":${JSON.stringify(state)}}\n\nevent: end\ndata: {}\n\n`,
      ]),
    );
    expect(await collect(streamInterviewReply(TAB))).toEqual([
      { type: 'text', text: 'Hel' },
      { type: 'text', text: 'lo' },
      { type: 'done', state },
    ]);
    const init = fetchFn.mock.calls[0]![1]!;
    expect(new Headers(init.headers).get('x-interview-connection')).toBe(TAB);
    expect(init.credentials).toBe('include');
  });

  it('turns a JSON error before the first token into an ApiError with its status', async () => {
    mockFetch(
      async () =>
        new Response(
          JSON.stringify({
            error: {
              code: 'CONFLICT',
              message: 'This interview is open in another tab or window.',
              details: { reason: 'SESSION_OPEN_ELSEWHERE' },
              requestId: 'r1',
            },
          }),
          { status: 409 },
        ),
    );
    const err = await failure(streamInterviewReply(TAB));
    expect(err).toMatchObject({ status: 409, details: { reason: 'SESSION_OPEN_ELSEWHERE' } });
  });

  it('maps `event: error` after streaming began: conflicts to 409, the rest to 503', async () => {
    const midStream = (code: string) =>
      sse([
        'data: {"type":"text","text":"Partial"}\n\n',
        `event: error\ndata: {"code":"${code}","message":"The interviewer could not finish replying. Please try again.","requestId":"r2"}\n\n`,
      ]);
    mockFetch(async () => midStream('SERVICE_UNAVAILABLE'));
    expect(await failure(streamInterviewReply(TAB))).toMatchObject({
      status: 503,
      message: 'The interviewer could not finish replying. Please try again.',
    });
    mockFetch(async () => midStream('CONFLICT'));
    expect((await failure(streamInterviewReply(TAB))).status).toBe(409);
  });

  it('treats a stream that ends without `done` as interrupted (the reply was not saved)', async () => {
    mockFetch(async () => sse(['data: {"type":"text","text":"Half a sen"}\n\n']));
    expect(await failure(streamInterviewReply(TAB))).toMatchObject({
      status: 0,
      code: 'NETWORK_ERROR',
    });
  });

  it('reports a network failure, and rethrows an abort as-is', async () => {
    mockFetch(async () => {
      throw new TypeError('Failed to fetch');
    });
    expect((await failure(streamInterviewReply(TAB))).code).toBe('NETWORK_ERROR');

    const controller = new AbortController();
    mockFetch(async () => {
      controller.abort(new DOMException('Left the page', 'AbortError'));
      throw new DOMException('aborted', 'AbortError');
    });
    await expect(collect(streamInterviewReply(TAB, controller.signal))).rejects.toMatchObject({
      message: 'Left the page',
    });
  });

  it('rejects malformed events', async () => {
    mockFetch(async () => sse(['data: {"type":"surprise"}\n\n']));
    expect((await failure(streamInterviewReply(TAB))).code).toBe('INVALID_RESPONSE');
  });
});
