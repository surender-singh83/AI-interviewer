import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { testConfig } from '../../../test/helpers';
import { createAnthropicProvider } from '../llm.client';
import { LlmProviderError, type LlmRequest } from '../llm.types';

// The real SDK against a local stand-in for the Messages API: checks request mapping (cache
// control, forced tool), response/usage mapping, streaming, retries and error mapping, offline.

type Handler = (
  body: Record<string, unknown>,
  req: IncomingMessage,
) => {
  status: number;
  json?: unknown;
  sse?: string[];
};

let server: Server;
let baseUrl: string;
let handler: Handler;
const received: Record<string, unknown>[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c: Buffer) => (raw += c.toString()));
    req.on('end', () => {
      const body = JSON.parse(raw || '{}') as Record<string, unknown>;
      received.push(body);
      const out = handler(body, req);
      if (out.sse) {
        res.writeHead(out.status, { 'content-type': 'text/event-stream' });
        for (const event of out.sse) res.write(event);
        res.end();
        return;
      }
      res.writeHead(out.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(out.json));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
beforeEach(() => {
  received.length = 0;
});

const provider = (maxRetries = 0) =>
  createAnthropicProvider({ ...testConfig().llm, apiKey: 'test-key', baseUrl, maxRetries });

const message = (content: unknown[], stop = 'end_turn') => ({
  id: 'msg_1',
  type: 'message',
  role: 'assistant',
  model: 'claude-sonnet-5-5',
  content,
  stop_reason: stop,
  stop_sequence: null,
  usage: {
    input_tokens: 120,
    output_tokens: 30,
    cache_read_input_tokens: 100,
    cache_creation_input_tokens: 0,
  },
});

const request: LlmRequest = {
  promptId: 'p',
  model: 'claude-sonnet-5-5',
  system: [{ text: 'You are helpful.', cache: true }, { text: 'Job context' }],
  messages: [{ role: 'user', content: 'Hi' }],
  maxTokens: 50,
  temperature: 0.2,
};

describe('Anthropic provider (S1, S6)', () => {
  it('maps the request (cache_control on cached blocks) and the response usage', async () => {
    handler = () => ({ status: 200, json: message([{ type: 'text', text: 'Hello' }]) });

    const res = await provider().complete(request);

    expect(res).toEqual({
      model: 'claude-sonnet-5-5',
      text: 'Hello',
      toolCall: null,
      stopReason: 'end_turn',
      usage: { inputTokens: 120, outputTokens: 30, cacheReadTokens: 100, cacheWriteTokens: 0 },
    });
    expect(received[0]).toMatchObject({
      model: 'claude-sonnet-5-5',
      max_tokens: 50,
      temperature: 0.2,
      system: [
        { type: 'text', text: 'You are helpful.', cache_control: { type: 'ephemeral' } },
        { type: 'text', text: 'Job context' },
      ],
      messages: [{ role: 'user', content: 'Hi' }],
    });
    expect((received[0]!.system as object[])[1]).not.toHaveProperty('cache_control');
  });

  it('forces the tool and returns its input', async () => {
    handler = () => ({
      status: 200,
      json: message(
        [{ type: 'tool_use', id: 'toolu_1', name: 'record', input: { score: 3 } }],
        'tool_use',
      ),
    });

    const res = await provider().complete({
      ...request,
      tool: { name: 'record', description: 'Record', inputSchema: { type: 'object' } },
      messages: [
        { role: 'user', content: 'Score' },
        {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 'toolu_0', name: 'record', input: {} }],
        },
        {
          role: 'user',
          content: [{ type: 'tool_result', toolUseId: 'toolu_0', content: 'bad', isError: true }],
        },
      ],
    });

    expect(res.toolCall).toEqual({ id: 'toolu_1', name: 'record', input: { score: 3 } });
    expect(received[0]).toMatchObject({
      tools: [{ name: 'record', input_schema: { type: 'object' } }],
      tool_choice: { type: 'tool', name: 'record' },
    });
    expect((received[0]!.messages as { content: unknown }[])[2]!.content).toEqual([
      { type: 'tool_result', tool_use_id: 'toolu_0', content: 'bad', is_error: true },
    ]);
  });

  it('streams text deltas and finishes with the full message', async () => {
    const final = message([{ type: 'text', text: 'Hi there' }]);
    const sse = (event: string, data: unknown) =>
      `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    handler = () => ({
      status: 200,
      sse: [
        sse('message_start', {
          type: 'message_start',
          message: {
            ...final,
            content: [],
            stop_reason: null,
            usage: { ...final.usage, output_tokens: 0 },
          },
        }),
        sse('content_block_start', {
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'text', text: '' },
        }),
        sse('content_block_delta', {
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'text_delta', text: 'Hi ' },
        }),
        sse('content_block_delta', {
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'text_delta', text: 'there' },
        }),
        sse('content_block_stop', { type: 'content_block_stop', index: 0 }),
        sse('message_delta', {
          type: 'message_delta',
          delta: { stop_reason: 'end_turn', stop_sequence: null },
          usage: { output_tokens: 30 },
        }),
        sse('message_stop', { type: 'message_stop' }),
      ],
    });

    const events = [];
    for await (const event of provider().stream(request)) events.push(event);

    // Usage is reported as soon as it is known (input at message_start, output at message_delta),
    // so a stream cut off midway can still be billed (F09 review fix).
    expect(events.slice(0, 4)).toEqual([
      { type: 'usage', usage: expect.objectContaining({ outputTokens: 0 }) },
      { type: 'text', text: 'Hi ' },
      { type: 'text', text: 'there' },
      { type: 'usage', usage: expect.objectContaining({ outputTokens: 30 }) },
    ]);
    expect((events[0] as { usage: { inputTokens: number } }).usage.inputTokens).toBeGreaterThan(0);
    expect(events[4]).toMatchObject({
      type: 'done',
      response: { text: 'Hi there', stopReason: 'end_turn', usage: { outputTokens: 30 } },
    });
  });

  it('retries transient failures, then maps errors to provider-neutral kinds', async () => {
    let calls = 0;
    handler = () => {
      calls++;
      return calls === 1
        ? {
            status: 529,
            json: { type: 'error', error: { type: 'overloaded_error', message: 'x' } },
          }
        : { status: 200, json: message([{ type: 'text', text: 'ok' }]) };
    };
    await expect(provider(1).complete(request)).resolves.toMatchObject({ text: 'ok' });
    expect(calls).toBe(2);

    handler = () => ({
      status: 429,
      json: { type: 'error', error: { type: 'rate_limit_error', message: 'x' } },
    });
    const limited = await provider(0)
      .complete(request)
      .catch((e: unknown) => e);
    expect(limited).toBeInstanceOf(LlmProviderError);
    expect(limited).toMatchObject({ kind: 'rate_limited', status: 429, transient: true });

    handler = () => ({
      status: 401,
      json: { type: 'error', error: { type: 'authentication_error', message: 'x' } },
    });
    await expect(provider(0).complete(request)).rejects.toMatchObject({ kind: 'auth' });
  });

  it('maps connection failures', async () => {
    const offline = createAnthropicProvider({
      ...testConfig().llm,
      apiKey: 'k',
      baseUrl: 'http://127.0.0.1:9',
      maxRetries: 0,
    });
    await expect(offline.complete(request)).rejects.toMatchObject({ kind: 'connection' });
  });
});
