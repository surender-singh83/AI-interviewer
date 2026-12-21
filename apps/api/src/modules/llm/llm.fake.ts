import {
  LlmProviderError,
  type LlmProvider,
  type LlmRequest,
  type LlmResponse,
  type LlmStopReason,
  type LlmUsage,
} from './llm.types';

// Fake LLM for tests (F07-S8): scripted responses by promptId, fully offline.

export interface FakeReply {
  /** Plain text answer (generateText / stream). Streams are split into word-sized chunks. */
  text?: string;
  /** Input of the forced tool call (generateStructured). */
  toolInput?: unknown;
  stopReason?: LlmStopReason;
  usage?: Partial<LlmUsage>;
  /** Fail this call instead of answering. */
  error?: LlmProviderError;
}

type Script = FakeReply | FakeReply[] | ((request: LlmRequest) => FakeReply);

export interface FakeLlmProvider extends LlmProvider {
  /** Every request received, in order (assert on prompts and parameters). */
  calls: LlmRequest[];
  /** Replace or add the script for a prompt. */
  script(promptId: string, reply: Script): void;
}

const DEFAULT_USAGE: LlmUsage = {
  inputTokens: 100,
  outputTokens: 20,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

/**
 * A list of replies is consumed in order (the last one repeats); a function computes the reply
 * from the request. A prompt without a script fails loudly, so tests never call it by accident.
 */
export function createFakeLlmProvider(scripts: Record<string, Script> = {}): FakeLlmProvider {
  const calls: LlmRequest[] = [];
  const queues = new Map<string, Script>(Object.entries(scripts));
  const cursor = new Map<string, number>();

  function reply(request: LlmRequest): LlmResponse {
    calls.push(structuredClone(request));
    const script = queues.get(request.promptId);
    if (!script) throw new Error(`Fake LLM: no scripted reply for prompt "${request.promptId}"`);

    let next: FakeReply;
    if (typeof script === 'function') next = script(request);
    else if (Array.isArray(script)) {
      const i = cursor.get(request.promptId) ?? 0;
      cursor.set(request.promptId, i + 1);
      next = script[Math.min(i, script.length - 1)]!;
    } else next = script;

    if (next.error) throw next.error;
    const isTool = next.toolInput !== undefined;
    return {
      model: request.model,
      text: next.text ?? '',
      toolCall: isTool
        ? {
            id: `toolu_fake_${calls.length}`,
            name: request.tool?.name ?? 'tool',
            input: next.toolInput,
          }
        : null,
      stopReason: next.stopReason ?? (isTool ? 'tool_use' : 'end_turn'),
      usage: { ...DEFAULT_USAGE, ...next.usage },
    };
  }

  return {
    calls,
    script(promptId, script) {
      queues.set(promptId, script);
      cursor.delete(promptId);
    },
    async complete(request) {
      return reply(request);
    },
    async *stream(request) {
      const response = reply(request);
      // Like the real API: input usage is known when the message starts, output at the end.
      yield { type: 'usage', usage: { ...response.usage, outputTokens: 0 } };
      for (const chunk of response.text.match(/\S+\s*/g) ?? []) {
        yield { type: 'text', text: chunk };
      }
      yield { type: 'done', response };
    },
  };
}

/** A provider for when no API key is configured: every call fails with `not_configured`. */
export function createUnconfiguredLlmProvider(secret = 'ANTHROPIC_API_KEY'): LlmProvider {
  const fail = () =>
    new LlmProviderError('not_configured', `${secret} is not set; AI features are off.`);
  return {
    async complete() {
      throw fail();
    },
    // eslint-disable-next-line require-yield -- always throws before yielding
    async *stream() {
      throw fail();
    },
  };
}
