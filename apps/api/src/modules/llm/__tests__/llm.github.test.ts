import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createGithubModelsProvider } from '../llm.github';
import { LlmProviderError, type LlmRequest } from '../llm.types';

// The GitHub Models provider against a local stand-in for the chat completions API: request and
// response mapping, forced tool calls, streaming, retries and error mapping, offline.

type Handler = (
  body: Record<string, unknown>,
  req: IncomingMessage,
) => {
  status: number;
  json?: unknown;
  sse?: string[];
  headers?: Record<string, string>;
};

let server: Server;
let baseUrl: string;
let handler: Handler;
const received: { body: Record<string, unknown>; req: IncomingMessage }[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c: Buffer) => (raw += c.toString()));
    req.on('end', () => {
      const body = JSON.parse(raw || '{}') as Record<string, unknown>;
      received.push({ body, req });
      const out = handler(body, req);
      if (out.sse) {
        res.writeHead(out.status, { 'content-type': 'text/event-stream', ...out.headers });
        for (const event of out.sse) res.write(event);
        res.end();
        return;
      }
      res.writeHead(out.status, { 'content-type': 'application/json', ...out.headers });
      res.end(JSON.stringify(out.json ?? {}));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/inference`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
beforeEach(() => {
  received.length = 0;
});

const provider = (maxRetries = 0, timeoutMs = 5_000) =>
  createGithubModelsProvider({ token: 'test-token', baseUrl, maxRetries, timeoutMs });

const completion = (message: Record<string, unknown>, finish = 'stop') => ({
  id: 'chatcmpl-1',
  model: 'openai/gpt-4.1',
  choices: [{ index: 0, message: { role: 'assistant', ...message }, finish_reason: finish }],
  usage: {
    prompt_tokens: 120,
    completion_tokens: 30,
    prompt_tokens_details: { cached_tokens: 100 },
  },
});

const request: LlmRequest = {
  promptId: 'p',
  model: 'openai/gpt-4.1',
  system: [{ text: 'You are helpful.', cache: true }, { text: 'Job context' }],
  messages: [{ role: 'user', content: 'Hi' }],
  maxTokens: 50,
  temperature: 0.2,
};

const sse = (data: unknown) =>
  `data: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`;

describe('GitHub Models provider', () => {
  it('maps the request and the response usage', async () => {
    handler = () => ({ status: 200, json: completion({ content: 'Hello' }) });

    const res = await provider().complete(request);

    expect(res).toEqual({
      model: 'openai/gpt-4.1',
      text: 'Hello',
      toolCall: null,
      stopReason: 'end_turn',
      // Input excludes cache reads, as with the Anthropic provider.
      usage: { inputTokens: 20, outputTokens: 30, cacheReadTokens: 100, cacheWriteTokens: 0 },
    });
    const { body, req } = received[0]!;
    expect(req.url).toBe('/inference/chat/completions');
    expect(req.headers.authorization).toBe('Bearer test-token');
    expect(body).toEqual({
      model: 'openai/gpt-4.1',
      max_completion_tokens: 50,
      temperature: 0.2,
      messages: [
        { role: 'system', content: 'You are helpful.\n\nJob context' },
        { role: 'user', content: 'Hi' },
      ],
    });
  });

  it('uses max_tokens for non-OpenAI models and drops temperature for reasoning models', async () => {
    handler = () => ({ status: 200, json: completion({ content: 'ok' }) });

    await provider().complete({ ...request, model: 'meta/llama-3.3-70b-instruct' });
    await provider().complete({ ...request, model: 'openai/gpt-5-mini' });

    expect(received[0]!.body).toMatchObject({ max_tokens: 50, temperature: 0.2 });
    expect(received[0]!.body).not.toHaveProperty('max_completion_tokens');
    expect(received[1]!.body).toMatchObject({ max_completion_tokens: 50 });
    expect(received[1]!.body).not.toHaveProperty('temperature');
  });

  it('forces the tool, maps repair turns and returns the parsed tool input', async () => {
    handler = () => ({
      status: 200,
      json: completion({
        content: null,
        tool_calls: [
          {
            id: 'call_1',
            type: 'function',
            function: { name: 'record', arguments: '{"score":3}' },
          },
        ],
      }),
    });

    const res = await provider().complete({
      ...request,
      tool: { name: 'record', description: 'Record', inputSchema: { type: 'object' } },
      messages: [
        { role: 'user', content: 'Score' },
        {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 'call_0', name: 'record', input: { score: 'x' } }],
        },
        {
          role: 'user',
          content: [
            { type: 'tool_result', toolUseId: 'call_0', content: 'bad', isError: true },
            { type: 'text', text: 'Fix it.' },
          ],
        },
      ],
    });

    // A forced call finishes with "stop"; it is still a tool use.
    expect(res).toMatchObject({
      toolCall: { id: 'call_1', name: 'record', input: { score: 3 } },
      stopReason: 'tool_use',
    });
    expect(received[0]!.body).toMatchObject({
      tools: [
        {
          type: 'function',
          function: { name: 'record', description: 'Record', parameters: { type: 'object' } },
        },
      ],
      tool_choice: { type: 'function', function: { name: 'record' } },
    });
    expect((received[0]!.body.messages as unknown[]).slice(2)).toEqual([
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: 'call_0',
            type: 'function',
            function: { name: 'record', arguments: '{"score":"x"}' },
          },
        ],
      },
      { role: 'tool', tool_call_id: 'call_0', content: 'Error: bad' },
      { role: 'user', content: 'Fix it.' },
    ]);
  });

  it('keeps malformed tool arguments as a string so the repair retry can run', async () => {
    handler = () => ({
      status: 200,
      json: completion({
        tool_calls: [
          { id: 'call_1', type: 'function', function: { name: 'record', arguments: '{"score":' } },
        ],
      }),
    });
    const res = await provider().complete(request);
    expect(res.toolCall).toEqual({ id: 'call_1', name: 'record', input: '{"score":' });
  });

  it('maps length and content-filter finishes', async () => {
    handler = () => ({ status: 200, json: completion({ content: 'cut' }, 'length') });
    await expect(provider().complete(request)).resolves.toMatchObject({ stopReason: 'max_tokens' });

    handler = () => ({ status: 200, json: completion({ content: '' }, 'content_filter') });
    await expect(provider().complete(request)).resolves.toMatchObject({ stopReason: 'refusal' });

    handler = () => ({ status: 200, json: completion({ content: null, refusal: 'No.' }) });
    await expect(provider().complete(request)).resolves.toMatchObject({ stopReason: 'refusal' });
  });

  it('streams text deltas and usage, then finishes with the full response', async () => {
    handler = () => ({
      status: 200,
      sse: [
        sse({ model: 'openai/gpt-4.1', choices: [{ index: 0, delta: { role: 'assistant' } }] }),
        sse({ choices: [{ index: 0, delta: { content: 'Hi ' } }] }),
        sse({ choices: [{ index: 0, delta: { content: 'there' } }] }),
        sse({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }),
        sse({ choices: [], usage: { prompt_tokens: 40, completion_tokens: 2 } }),
        sse('[DONE]'),
      ],
    });

    const events = [];
    for await (const event of provider().stream(request)) events.push(event);

    expect(received[0]!.body).toMatchObject({
      stream: true,
      stream_options: { include_usage: true },
    });
    expect(events).toEqual([
      { type: 'text', text: 'Hi ' },
      { type: 'text', text: 'there' },
      {
        type: 'usage',
        usage: { inputTokens: 40, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 },
      },
      {
        type: 'done',
        response: {
          model: 'openai/gpt-4.1',
          text: 'Hi there',
          toolCall: null,
          stopReason: 'end_turn',
          usage: { inputTokens: 40, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 },
        },
      },
    ]);
  });

  it('assembles a streamed tool call from argument fragments', async () => {
    const delta = (d: unknown) => sse({ choices: [{ index: 0, delta: { tool_calls: [d] } }] });
    handler = () => ({
      status: 200,
      sse: [
        delta({ index: 0, id: 'call_1', function: { name: 'record', arguments: '' } }),
        delta({ index: 0, function: { arguments: '{"sco' } }),
        delta({ index: 0, function: { arguments: 're":4}' } }),
        sse({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }),
        sse('[DONE]'),
      ],
    });

    const events = [];
    for await (const event of provider().stream(request)) events.push(event);

    expect(events.at(-1)).toMatchObject({
      type: 'done',
      response: { toolCall: { id: 'call_1', name: 'record', input: { score: 4 } } },
    });
  });

  it('retries transient failures, then maps errors to provider-neutral kinds', async () => {
    let calls = 0;
    handler = () => {
      calls++;
      return calls === 1
        ? { status: 503, json: { error: { code: 'unavailable' } }, headers: { 'retry-after': '0' } }
        : { status: 200, json: completion({ content: 'ok' }) };
    };
    await expect(provider(1).complete(request)).resolves.toMatchObject({ text: 'ok' });
    expect(calls).toBe(2);

    handler = () => ({ status: 429, json: { error: { code: 'RateLimitReached' } } });
    const limited = await provider(0)
      .complete(request)
      .catch((e: unknown) => e);
    expect(limited).toBeInstanceOf(LlmProviderError);
    expect(limited).toMatchObject({ kind: 'rate_limited', status: 429, transient: true });

    handler = () => ({ status: 401, json: { error: { code: 'unauthorized' } } });
    await expect(provider(0).complete(request)).rejects.toMatchObject({ kind: 'auth' });

    handler = () => ({ status: 400, json: { error: { code: 'unknown_model' } } });
    await expect(provider(0).complete(request)).rejects.toMatchObject({ kind: 'bad_request' });
  });

  it('does not wait out a long retry-after (free-tier daily limit)', async () => {
    let calls = 0;
    handler = () => {
      calls++;
      return { status: 429, json: {}, headers: { 'retry-after': '3600' } };
    };
    await expect(provider(2).complete(request)).rejects.toMatchObject({ kind: 'rate_limited' });
    expect(calls).toBe(1);
  });

  it('maps timeouts and connection failures', async () => {
    // A server that never answers: the 1 s per-attempt timeout fires first.
    const slow = createServer(() => {});
    await new Promise<void>((resolve) => slow.listen(0, '127.0.0.1', resolve));
    const slowUrl = `http://127.0.0.1:${(slow.address() as AddressInfo).port}`;
    try {
      const timingOut = createGithubModelsProvider({
        token: 't',
        baseUrl: slowUrl,
        maxRetries: 0,
        timeoutMs: 1_000,
      });
      await expect(timingOut.complete(request)).rejects.toMatchObject({ kind: 'timeout' });
    } finally {
      slow.closeAllConnections();
      await new Promise<void>((resolve) => slow.close(() => resolve()));
    }

    const offline = createGithubModelsProvider({
      token: 't',
      baseUrl: 'http://127.0.0.1:9',
      maxRetries: 0,
      timeoutMs: 5_000,
    });
    await expect(offline.complete(request)).rejects.toMatchObject({ kind: 'connection' });
  });
});
