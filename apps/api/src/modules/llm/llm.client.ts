import Anthropic from '@anthropic-ai/sdk';

import type { AppConfig } from '../../config';

import {
  LlmProviderError,
  type LlmContentBlock,
  type LlmErrorKind,
  type LlmMessage,
  type LlmProvider,
  type LlmRequest,
  type LlmResponse,
  type LlmStopReason,
  type LlmTextBlock,
  type LlmUsage,
} from './llm.types';

// The ONLY file in the codebase that imports @anthropic-ai/sdk (CLAUDE.md, LLM rules).

type SdkMessage = Anthropic.Messages.Message;
type SdkParams = Anthropic.Messages.MessageCreateParamsNonStreaming;

function toSystem(blocks: LlmTextBlock[]): Anthropic.Messages.TextBlockParam[] {
  return blocks.map((b) => ({
    type: 'text',
    text: b.text,
    ...(b.cache ? { cache_control: { type: 'ephemeral' } } : {}),
  }));
}

function toContent(block: LlmContentBlock): Anthropic.Messages.ContentBlockParam {
  switch (block.type) {
    case 'text':
      return { type: 'text', text: block.text };
    case 'tool_use':
      return { type: 'tool_use', id: block.id, name: block.name, input: block.input };
    case 'tool_result':
      return {
        type: 'tool_result',
        tool_use_id: block.toolUseId,
        content: block.content,
        ...(block.isError ? { is_error: true } : {}),
      };
  }
}

function toMessages(messages: LlmMessage[]): Anthropic.Messages.MessageParam[] {
  return messages.map((m) => ({
    role: m.role,
    content: typeof m.content === 'string' ? m.content : m.content.map(toContent),
  }));
}

function toParams(request: LlmRequest): SdkParams {
  return {
    model: request.model,
    max_tokens: request.maxTokens,
    system: toSystem(request.system),
    messages: toMessages(request.messages),
    ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
    ...(request.tool
      ? {
          tools: [
            {
              name: request.tool.name,
              description: request.tool.description,
              input_schema: request.tool.inputSchema as Anthropic.Messages.Tool.InputSchema,
            },
          ],
          tool_choice: { type: 'tool', name: request.tool.name },
        }
      : {}),
  };
}

const STOP_REASONS = new Set<string>([
  'end_turn',
  'max_tokens',
  'stop_sequence',
  'tool_use',
  'refusal',
]);

function fromMessage(message: SdkMessage): LlmResponse {
  let text = '';
  let toolCall: LlmResponse['toolCall'] = null;
  for (const block of message.content) {
    if (block.type === 'text') text += block.text;
    else if (block.type === 'tool_use' && !toolCall) {
      toolCall = { id: block.id, name: block.name, input: block.input };
    }
  }
  const reason = message.stop_reason ?? 'other';
  return {
    model: message.model,
    text,
    toolCall,
    stopReason: (STOP_REASONS.has(reason) ? reason : 'other') as LlmStopReason,
    usage: toUsage(message.usage),
  };
}

function toUsage(usage: SdkMessage['usage']): LlmUsage {
  return {
    inputTokens: usage.input_tokens,
    outputTokens: usage.output_tokens,
    cacheReadTokens: usage.cache_read_input_tokens ?? 0,
    cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
  };
}

/** Maps SDK errors to provider-neutral kinds. Messages never include request content. */
export function toProviderError(err: unknown): LlmProviderError {
  if (err instanceof LlmProviderError) return err;
  if (err instanceof Anthropic.APIConnectionTimeoutError) {
    return new LlmProviderError('timeout', 'LLM request timed out');
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return new LlmProviderError('connection', 'Could not reach the LLM provider');
  }
  if (err instanceof Anthropic.APIError) {
    const status = err.status;
    let kind: LlmErrorKind = 'unknown';
    if (status === 429) kind = 'rate_limited';
    else if (status === 529 || (status !== undefined && status >= 500)) kind = 'overloaded';
    else if (status === 401 || status === 403) kind = 'auth';
    else if (status === 400 || status === 404 || status === 413 || status === 422) {
      kind = 'bad_request';
    }
    return new LlmProviderError(kind, `LLM provider returned ${status ?? 'an error'}`, status);
  }
  return new LlmProviderError('unknown', 'Unexpected LLM client error');
}

/**
 * Claude API provider (F07-S1). The SDK retries 408/409/429/5xx and connection errors with
 * exponential backoff (`maxRetries`) and enforces `timeoutMs` per attempt.
 */
export function createAnthropicProvider(
  config: AppConfig['llm'] & {
    apiKey: string;
    /** Tests point this at a local mock. */ baseUrl?: string;
  },
): LlmProvider {
  const client = new Anthropic({
    apiKey: config.apiKey,
    maxRetries: config.maxRetries,
    timeout: config.timeoutMs,
    ...(config.baseUrl ? { baseURL: config.baseUrl } : {}),
  });

  return {
    async complete(request) {
      try {
        return fromMessage(await client.messages.create(toParams(request)));
      } catch (err) {
        throw toProviderError(err);
      }
    },

    async *stream(request) {
      const stream = client.messages.stream(toParams(request));
      try {
        let usage = null as LlmUsage | null;
        for await (const event of stream) {
          if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
            yield { type: 'text', text: event.delta.text };
          } else if (event.type === 'message_start') {
            // Input tokens are billed from here on, even if the stream is cut off later.
            usage = toUsage(event.message.usage);
            yield { type: 'usage', usage };
          } else if (event.type === 'message_delta' && usage) {
            usage = { ...usage, outputTokens: event.usage.output_tokens };
            yield { type: 'usage', usage };
          }
        }
        yield { type: 'done', response: fromMessage(await stream.finalMessage()) };
      } catch (err) {
        throw toProviderError(err);
      } finally {
        // Stops the HTTP request if the consumer gave up early.
        if (!stream.ended) stream.abort();
      }
    },
  };
}
