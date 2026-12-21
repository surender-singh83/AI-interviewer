import type { AppConfig } from '../../config';

import {
  LlmProviderError,
  type LlmErrorKind,
  type LlmMessage,
  type LlmProvider,
  type LlmRequest,
  type LlmResponse,
  type LlmStopReason,
  type LlmUsage,
} from './llm.types';

// GitHub Models provider: a development stand-in for the Claude API (LLM_PROVIDER=github). It
// speaks the OpenAI-style chat completions API over plain fetch, so no extra SDK is needed.
// Differences from the Anthropic provider: no prompt-caching hints (`cache` flags are ignored;
// automatic cache hits are still reported), and quality and limits depend on the chosen model.

type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ChatToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

interface ChatToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

interface ChatCompletion {
  model?: string;
  choices?: {
    message?: { content?: string | null; tool_calls?: ChatToolCall[]; refusal?: string | null };
    finish_reason?: string | null;
  }[];
  usage?: ChatUsage | null;
}

interface ChatUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number } | null;
}

interface ChatChunk {
  model?: string;
  choices?: {
    delta?: {
      content?: string | null;
      refusal?: string | null;
      tool_calls?: {
        index: number;
        id?: string;
        function?: { name?: string; arguments?: string };
      }[];
    };
    finish_reason?: string | null;
  }[];
  usage?: ChatUsage | null;
}

function toMessages(request: LlmRequest): ChatMessage[] {
  const out: ChatMessage[] = [];
  const system = request.system.map((b) => b.text).join('\n\n');
  if (system) out.push({ role: 'system', content: system });
  for (const m of request.messages) out.push(...toChatMessages(m));
  return out;
}

function toChatMessages(message: LlmMessage): ChatMessage[] {
  if (typeof message.content === 'string') {
    return [{ role: message.role, content: message.content }];
  }
  const text = message.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n');
  if (message.role === 'assistant') {
    const toolCalls = message.content.flatMap((b): ChatToolCall[] =>
      b.type === 'tool_use'
        ? [
            {
              id: b.id,
              type: 'function',
              function: { name: b.name, arguments: JSON.stringify(b.input) },
            },
          ]
        : [],
    );
    return [
      {
        role: 'assistant',
        content: text || null,
        ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
      },
    ];
  }
  // Tool results must directly follow the assistant tool call; any user text comes after them.
  const out: ChatMessage[] = message.content.flatMap((b): ChatMessage[] =>
    b.type === 'tool_result'
      ? [
          {
            role: 'tool',
            tool_call_id: b.toolUseId,
            content: b.isError ? `Error: ${b.content}` : b.content,
          },
        ]
      : [],
  );
  if (text) out.push({ role: 'user', content: text });
  return out;
}

/** OpenAI's reasoning models take `max_completion_tokens` and only the default temperature. */
function isOpenAiReasoningModel(model: string): boolean {
  return /^openai\/(o\d|gpt-5)/.test(model);
}

function toBody(request: LlmRequest, stream: boolean): Record<string, unknown> {
  const reasoning = isOpenAiReasoningModel(request.model);
  return {
    model: request.model,
    messages: toMessages(request),
    ...(request.model.startsWith('openai/')
      ? { max_completion_tokens: request.maxTokens }
      : { max_tokens: request.maxTokens }),
    ...(request.temperature === undefined || reasoning ? {} : { temperature: request.temperature }),
    ...(request.tool
      ? {
          tools: [
            {
              type: 'function',
              function: {
                name: request.tool.name,
                description: request.tool.description,
                parameters: request.tool.inputSchema,
              },
            },
          ],
          tool_choice: { type: 'function', function: { name: request.tool.name } },
        }
      : {}),
    ...(stream ? { stream: true, stream_options: { include_usage: true } } : {}),
  };
}

function toStopReason(finish: string | null | undefined, hasToolCall: boolean): LlmStopReason {
  // A forced tool call usually finishes with "stop", not "tool_calls".
  if (hasToolCall) return 'tool_use';
  switch (finish) {
    case 'stop':
      return 'end_turn';
    case 'length':
      return 'max_tokens';
    case 'tool_calls':
      return 'tool_use';
    case 'content_filter':
      return 'refusal';
    default:
      return 'other';
  }
}

function toUsage(usage: ChatUsage | null | undefined): LlmUsage {
  const cached = usage?.prompt_tokens_details?.cached_tokens ?? 0;
  return {
    // Same meaning as the Anthropic provider: input excludes tokens read from the cache.
    inputTokens: Math.max(0, (usage?.prompt_tokens ?? 0) - cached),
    outputTokens: usage?.completion_tokens ?? 0,
    cacheReadTokens: cached,
    cacheWriteTokens: 0,
  };
}

/** Bad JSON stays a string, so the service's schema check fails and its repair retry runs. */
function parseArguments(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function toResponse(
  model: string,
  text: string,
  toolCall: { id: string; name: string; arguments: string } | null,
  finish: string | null | undefined,
  refused: boolean,
  usage: ChatUsage | null | undefined,
): LlmResponse {
  return {
    model,
    text,
    toolCall: toolCall
      ? { id: toolCall.id, name: toolCall.name, input: parseArguments(toolCall.arguments) }
      : null,
    stopReason: refused ? 'refusal' : toStopReason(finish, toolCall !== null),
    usage: toUsage(usage),
  };
}

function fromCompletion(completion: ChatCompletion, fallbackModel: string): LlmResponse {
  const choice = completion.choices?.[0];
  const call = choice?.message?.tool_calls?.[0];
  return toResponse(
    completion.model ?? fallbackModel,
    choice?.message?.content ?? '',
    call ? { id: call.id, name: call.function.name, arguments: call.function.arguments } : null,
    choice?.finish_reason,
    Boolean(choice?.message?.refusal),
    completion.usage,
  );
}

/** Maps HTTP statuses to provider-neutral kinds. Messages never include request content. */
export function statusToProviderError(status: number): LlmProviderError {
  let kind: LlmErrorKind = 'unknown';
  if (status === 429) kind = 'rate_limited';
  else if (status >= 500) kind = 'overloaded';
  else if (status === 401 || status === 403) kind = 'auth';
  else if ([400, 404, 413, 422].includes(status)) kind = 'bad_request';
  return new LlmProviderError(kind, `LLM provider returned ${status}`, status);
}

const MAX_RETRY_AFTER_MS = 60_000;

/** Wait before the next attempt, or null when a retry makes no sense. */
function retryDelayMs(err: LlmProviderError, attempt: number, retryAfter: string | null) {
  if (!err.transient) return null;
  const seconds = retryAfter === null ? NaN : Number(retryAfter);
  if (Number.isFinite(seconds)) {
    // Free-tier daily limits answer with hours: retrying would only hang the request.
    return seconds * 1000 > MAX_RETRY_AFTER_MS ? null : seconds * 1000;
  }
  return Math.min(500 * 2 ** attempt, 8_000);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function createGithubModelsProvider(
  config: Pick<AppConfig['llm'], 'timeoutMs' | 'maxRetries'> & { token: string; baseUrl: string },
): LlmProvider {
  const url = `${config.baseUrl.replace(/\/+$/, '')}/chat/completions`;

  /**
   * POSTs with a per-attempt timeout until the response headers arrive, retrying 429 / 5xx and
   * network errors with backoff. The caller must clear the returned timer once it has the body.
   */
  async function post(body: Record<string, unknown>) {
    for (let attempt = 0; ; attempt++) {
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, config.timeoutMs);
      const done = () => clearTimeout(timer);

      let error: LlmProviderError;
      let retryAfter: string | null = null;
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${config.token}`,
            'content-type': 'application/json',
            accept: body.stream ? 'text/event-stream' : 'application/json',
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        if (res.ok) return { res, controller, timedOut: () => timedOut, done };
        retryAfter = res.headers.get('retry-after');
        // Drain the body so the connection can be reused; its content is not logged.
        await res.body?.cancel().catch(() => {});
        error = statusToProviderError(res.status);
      } catch {
        error = timedOut
          ? new LlmProviderError('timeout', 'LLM request timed out')
          : new LlmProviderError('connection', 'Could not reach the LLM provider');
      }
      done();
      const delay = attempt < config.maxRetries ? retryDelayMs(error, attempt, retryAfter) : null;
      if (delay === null) throw error;
      await sleep(delay);
    }
  }

  return {
    async complete(request) {
      const { res, timedOut, done } = await post(toBody(request, false));
      try {
        return fromCompletion((await res.json()) as ChatCompletion, request.model);
      } catch {
        throw timedOut()
          ? new LlmProviderError('timeout', 'LLM request timed out')
          : new LlmProviderError('unknown', 'Unexpected LLM provider response');
      } finally {
        done();
      }
    },

    async *stream(request) {
      const { res, controller, done } = await post(toBody(request, true));
      // Headers arrived: from here the stream may run longer than the per-attempt timeout.
      done();
      let model = request.model;
      let text = '';
      let finish: string | null | undefined;
      let refused = false;
      let usage: ChatUsage | null = null;
      let call: { id: string; name: string; arguments: string } | null = null;
      try {
        if (!res.body) throw new LlmProviderError('unknown', 'Empty LLM stream');
        const decoder = new TextDecoder();
        let buffer = '';
        for await (const bytes of res.body as AsyncIterable<Uint8Array>) {
          buffer += decoder.decode(bytes, { stream: true });
          let newline: number;
          while ((newline = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, newline).trim();
            buffer = buffer.slice(newline + 1);
            if (!line.startsWith('data:')) continue;
            const data = line.slice(5).trim();
            if (data === '[DONE]') continue;
            const chunk = JSON.parse(data) as ChatChunk;
            if (chunk.model) model = chunk.model;
            if (chunk.usage) {
              usage = chunk.usage;
              yield { type: 'usage', usage: toUsage(usage) };
            }
            const choice = chunk.choices?.[0];
            if (!choice) continue;
            if (choice.finish_reason) finish = choice.finish_reason;
            if (choice.delta?.refusal) refused = true;
            if (choice.delta?.content) {
              text += choice.delta.content;
              yield { type: 'text', text: choice.delta.content };
            }
            // Only the first tool call matters (the forced one); later ones are ignored.
            for (const d of choice.delta?.tool_calls ?? []) {
              if (d.index !== 0) continue;
              call ??= { id: '', name: '', arguments: '' };
              if (d.id) call.id = d.id;
              if (d.function?.name) call.name = d.function.name;
              if (d.function?.arguments) call.arguments += d.function.arguments;
            }
          }
        }
        yield { type: 'done', response: toResponse(model, text, call, finish, refused, usage) };
      } catch (err) {
        if (err instanceof LlmProviderError) throw err;
        throw new LlmProviderError('connection', 'The LLM stream was interrupted');
      } finally {
        // Stops the HTTP request if the consumer gave up early.
        controller.abort();
      }
    },
  };
}
