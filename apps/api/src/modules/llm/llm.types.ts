// Provider-neutral LLM types (F07). `LlmProvider` is the seam between our service logic and a
// concrete backend: the Anthropic client (llm.client.ts) in production, the fake in tests.

/** Which configured model a prompt uses; the concrete model id comes from config (env). */
export type ModelRole = 'interviewer' | 'generation' | 'evaluation' | 'classification';

export interface LlmTextBlock {
  text: string;
  /** Mark long, stable blocks (system prompt, job context) for prompt caching. */
  cache?: boolean;
}

export interface LlmMessage {
  role: 'user' | 'assistant';
  /** Plain text, or raw provider content blocks (tool use / tool result) for repair turns. */
  content: string | LlmContentBlock[];
}

export type LlmContentBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; toolUseId: string; content: string; isError?: boolean };

export interface LlmTool {
  name: string;
  description: string;
  /** JSON Schema of the tool input. */
  inputSchema: Record<string, unknown>;
}

export interface LlmRequest {
  /** For the fake provider and for logs; never sent to the model. */
  promptId: string;
  model: string;
  system: LlmTextBlock[];
  messages: LlmMessage[];
  maxTokens: number;
  temperature?: number;
  /** When set, the model must answer by calling this tool (structured output). */
  tool?: LlmTool;
}

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export type LlmStopReason =
  'end_turn' | 'max_tokens' | 'stop_sequence' | 'tool_use' | 'refusal' | 'other';

export interface LlmResponse {
  model: string;
  /** Concatenated text blocks. */
  text: string;
  /** Input of the forced tool call, if the model made one. */
  toolCall: { id: string; name: string; input: unknown } | null;
  stopReason: LlmStopReason;
  usage: LlmUsage;
}

/**
 * `usage` reports the tokens counted so far (cumulative; the last one wins). Providers send it as
 * soon as they know, so a stream that is cut off can still be billed against the org budget.
 */
export type LlmStreamEvent =
  | { type: 'text'; text: string }
  | { type: 'usage'; usage: LlmUsage }
  | { type: 'done'; response: LlmResponse };

export interface LlmProvider {
  /** Single request. Implementations retry transient failures (429/5xx) and enforce a timeout. */
  complete(request: LlmRequest): Promise<LlmResponse>;
  /** Streams text deltas; the last event is always `done` with the full response. */
  stream(request: LlmRequest): AsyncIterable<LlmStreamEvent>;
}

export const LLM_ERROR_KINDS = [
  'not_configured',
  'rate_limited',
  'overloaded',
  'timeout',
  'connection',
  'auth',
  'bad_request',
  'unknown',
] as const;
export type LlmErrorKind = (typeof LLM_ERROR_KINDS)[number];

/** A provider failure, already mapped to a provider-neutral kind (no prompt content inside). */
export class LlmProviderError extends Error {
  constructor(
    readonly kind: LlmErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'LlmProviderError';
  }

  get transient(): boolean {
    return ['rate_limited', 'overloaded', 'timeout', 'connection'].includes(this.kind);
  }
}
