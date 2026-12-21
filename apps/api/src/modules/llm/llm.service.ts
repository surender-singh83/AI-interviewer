import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';

import { z } from 'zod';

import type { AppConfig } from '../../config';
import type { Logger } from '../../lib/logger';

import {
  LlmBudgetExceededError,
  LlmRefusedError,
  LlmUnavailableError,
  LlmUnusableAnswerError,
} from './llm.errors';
import {
  LlmProviderError,
  type LlmMessage,
  type LlmProvider,
  type LlmRequest,
  type LlmResponse,
  type LlmStopReason,
  type LlmUsage,
} from './llm.types';
import { systemBlocks, type PromptDefinition, type PromptRegistry } from './prompt.registry';
import type { LlmUsageRepository } from './usage.repository';

/** Who a call is for: every call is billed to an organisation (and optionally an interview). */
export interface LlmCallContext {
  orgId: string;
  interviewSessionId?: string;
}

export interface GenerateOptions {
  /** Pin a prompt version (default: the latest). */
  version?: number;
  /** Earlier conversation turns, sent before this prompt's user turn (live interview, F09). */
  history?: LlmMessage[];
}

/**
 * Options for structured calls. `check` adds rules the static schema cannot express (they depend
 * on the input, e.g. a time budget). It returns problems as short sentences; any problem is sent
 * back to the model in the same single repair turn as schema errors.
 */
export interface StructuredOptions<TOutput> extends GenerateOptions {
  check?: (data: TOutput) => string[];
}

export interface StructuredResult<TOutput> {
  data: TOutput;
  usage: LlmUsage;
  repaired: boolean;
  /** `LlmCall` row of the call whose answer was accepted (e.g. for `generatedByLlmCallId`). */
  llmCallId: string;
}

export interface TextResult {
  text: string;
  stopReason: LlmStopReason;
  /** True when the answer hit the token limit and was cut off. */
  truncated: boolean;
  usage: LlmUsage;
}

/** `llmCallId` on `done` links what the stream produced to its usage record (F09 messages). */
export type StreamChunk =
  { type: 'text'; text: string } | ({ type: 'done'; llmCallId: string } & TextResult);

/** What usage records need to know about a prompt. */
type PromptMeta = Pick<PromptDefinition, 'id' | 'version' | 'feature'>;

export interface LlmServiceDeps {
  provider: LlmProvider;
  registry: PromptRegistry;
  usage: LlmUsageRepository;
  config: Pick<AppConfig, 'llm'>;
  logger: Logger;
  now?: () => Date;
}

/** Start of the calendar month (UTC) that contains `date`: the budget period. */
export function monthStart(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

/** Compact, log-safe summary of Zod issues for the repair turn (paths and messages only). */
function describeIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 20)
    .map((i) => `- ${i.path.join('.') || '(root)'}: ${i.message}`)
    .join('\n');
}

/** JSON Schema for a tool input, from the prompt's Zod output schema. */
function toolInputSchema(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Record<
    string,
    unknown
  >;
  delete json.$schema;
  return json;
}

/**
 * The only way features talk to the LLM (F07). It resolves versioned prompts, enforces the
 * per-org budget, validates structured output (with one repair retry), records every call in
 * `LlmCall`, and maps provider failures to user-safe errors. Prompts and completions are never
 * logged: only ids, token counts and timings.
 */
export function createLlmService({
  provider,
  registry,
  usage,
  config,
  logger,
  now = () => new Date(),
}: LlmServiceDeps) {
  const { models, orgMonthlyTokenBudget: budget, budgetWarnRatio } = config.llm;
  const warned = new Set<string>();

  async function checkBudget(orgId: string): Promise<void> {
    if (budget <= 0) return;
    const used = await usage.tokensSince(orgId, monthStart(now()));
    if (used >= budget) {
      logger.warn({ orgId, used, limit: budget }, 'LLM budget exceeded; call blocked');
      throw new LlmBudgetExceededError({ used, limit: budget });
    }
    const key = `${orgId}:${monthStart(now()).toISOString()}`;
    if (used >= budget * budgetWarnRatio && !warned.has(key)) {
      warned.add(key);
      logger.warn({ orgId, used, limit: budget }, 'LLM budget nearly used');
    }
  }

  async function record(
    ctx: LlmCallContext,
    prompt: PromptMeta,
    model: string,
    startedAt: number,
    outcome: { usage?: LlmUsage; errorCode?: string },
  ): Promise<string> {
    const latencyMs = Math.round(performance.now() - startedAt);
    const u = outcome.usage;
    const call = {
      id: randomUUID(),
      orgId: ctx.orgId,
      interviewSessionId: ctx.interviewSessionId ?? null,
      feature: prompt.feature,
      promptId: prompt.id,
      promptVersion: prompt.version,
      model,
      inputTokens: u?.inputTokens ?? 0,
      outputTokens: u?.outputTokens ?? 0,
      cacheReadTokens: u?.cacheReadTokens ?? 0,
      cacheWriteTokens: u?.cacheWriteTokens ?? 0,
      latencyMs,
      status: outcome.errorCode ? ('ERROR' as const) : ('OK' as const),
      errorCode: outcome.errorCode ?? null,
    };
    logger.info(
      {
        promptId: call.promptId,
        promptVersion: call.promptVersion,
        model,
        status: call.status,
        errorCode: call.errorCode ?? undefined,
        inputTokens: call.inputTokens,
        outputTokens: call.outputTokens,
        cacheReadTokens: call.cacheReadTokens,
        latencyMs,
      },
      'LLM call',
    );
    // Usage tracking must never break the feature that called the model.
    await usage.record(call).catch((err: unknown) => {
      logger.error(
        { promptId: call.promptId, reason: err instanceof Error ? err.name : 'unknown' },
        'Failed to record LLM call',
      );
    });
    return call.id;
  }

  function toAppError(err: unknown): Error {
    if (err instanceof LlmProviderError) {
      if (err.kind === 'not_configured') {
        return new LlmUnavailableError('AI features are not configured on this server.');
      }
      return new LlmUnavailableError();
    }
    return err instanceof Error ? err : new Error('LLM call failed');
  }

  function errorCode(err: unknown): string {
    return err instanceof LlmProviderError ? err.kind : 'internal';
  }

  function buildRequest<TInput>(
    prompt: PromptDefinition<TInput, unknown>,
    input: TInput,
    options: GenerateOptions,
  ): LlmRequest {
    return {
      promptId: prompt.id,
      model: models[prompt.model],
      system: systemBlocks(prompt, input),
      messages: [...(options.history ?? []), { role: 'user', content: prompt.buildUser(input) }],
      maxTokens: prompt.maxTokens,
      temperature: prompt.temperature,
      ...(prompt.output
        ? {
            tool: {
              name: prompt.output.toolName,
              description: prompt.output.toolDescription,
              inputSchema: toolInputSchema(prompt.output.schema),
            },
          }
        : {}),
    };
  }

  /** One provider call with budget check, usage record and error mapping. */
  async function call(
    ctx: LlmCallContext,
    prompt: PromptMeta,
    request: LlmRequest,
  ): Promise<LlmResponse & { callId: string }> {
    await checkBudget(ctx.orgId);
    const startedAt = performance.now();
    let response: LlmResponse;
    try {
      response = await provider.complete(request);
    } catch (err) {
      await record(ctx, prompt, request.model, startedAt, { errorCode: errorCode(err) });
      throw toAppError(err);
    }
    const callId = await record(ctx, prompt, response.model, startedAt, {
      usage: response.usage,
      ...(response.stopReason === 'refusal' ? { errorCode: 'refusal' } : {}),
    });
    if (response.stopReason === 'refusal') throw new LlmRefusedError();
    return { ...response, callId };
  }

  function resolve<TInput, TOutput>(promptId: string, input: TInput, version?: number) {
    const prompt = registry.get<TInput, TOutput>(promptId, version);
    // Validate before spending tokens; a bad input is a programming error, not a user error.
    const parsed = prompt.inputSchema.parse(input);
    return { prompt, input: parsed };
  }

  const sum = (a: LlmUsage, b: LlmUsage): LlmUsage => ({
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
  });

  return {
    /** Version and model a call to this prompt would use now (stored for reproducibility, F10). */
    describe(promptId: string, version?: number): { id: string; version: number; model: string } {
      const prompt = registry.get(promptId, version);
      return { id: prompt.id, version: prompt.version, model: models[prompt.model] };
    },

    /** Free-text answer (F07-S3). */
    async generateText<TInput>(
      ctx: LlmCallContext,
      promptId: string,
      rawInput: TInput,
      options: GenerateOptions = {},
    ): Promise<TextResult> {
      const { prompt, input } = resolve<TInput, unknown>(promptId, rawInput, options.version);
      const response = await call(ctx, prompt, buildRequest(prompt, input, options));
      return {
        text: response.text,
        stopReason: response.stopReason,
        truncated: response.stopReason === 'max_tokens',
        usage: response.usage,
      };
    },

    /**
     * Typed result validated by the prompt's Zod schema (F07-S4). The model answers through a
     * forced tool call; if the answer does not validate, the issues are sent back once for a
     * repair attempt before giving up. `options.check` rules take part in the same repair turn.
     */
    async generateStructured<TInput, TOutput>(
      ctx: LlmCallContext,
      promptId: string,
      rawInput: TInput,
      options: StructuredOptions<TOutput> = {},
    ): Promise<StructuredResult<TOutput>> {
      const { prompt, input } = resolve<TInput, TOutput>(promptId, rawInput, options.version);
      if (!prompt.output) throw new Error(`Prompt ${prompt.id} has no output schema`);
      const { schema, toolName } = prompt.output;
      const request = buildRequest(prompt, input, options);

      /** The typed answer, or what to tell the model about it. */
      const evaluate = (
        response: LlmResponse,
      ): { ok: true; data: TOutput } | { ok: false; problem: string } => {
        if (!response.toolCall)
          return { ok: false, problem: `Answer by calling the ${toolName} tool.` };
        const parsed = schema.safeParse(response.toolCall.input);
        if (!parsed.success) {
          return {
            ok: false,
            problem: `The tool input did not match the schema:\n${describeIssues(parsed.error)}`,
          };
        }
        const problems = options.check?.(parsed.data) ?? [];
        if (problems.length > 0) {
          return {
            ok: false,
            problem: `The tool input broke these rules:\n${problems
              .slice(0, 20)
              .map((p) => `- ${p}`)
              .join('\n')}`,
          };
        }
        return { ok: true, data: parsed.data };
      };

      const first = await call(ctx, prompt, request);
      const firstResult = evaluate(first);
      if (firstResult.ok) {
        return {
          data: firstResult.data,
          usage: first.usage,
          repaired: false,
          llmCallId: first.callId,
        };
      }

      // Repair turn: show the model its own call and what was wrong with it.
      const { problem } = firstResult;
      const repairMessages: LlmMessage[] = first.toolCall
        ? [
            {
              role: 'assistant',
              content: [
                {
                  type: 'tool_use',
                  id: first.toolCall.id,
                  name: first.toolCall.name,
                  input: first.toolCall.input,
                },
              ],
            },
            {
              role: 'user',
              content: [
                {
                  type: 'tool_result',
                  toolUseId: first.toolCall.id,
                  isError: true,
                  content: `${problem}\nCall the tool again with corrected input.`,
                },
              ],
            },
          ]
        : [
            { role: 'assistant', content: first.text || '(no answer)' },
            { role: 'user', content: problem },
          ];
      const second = await call(ctx, prompt, {
        ...request,
        messages: [...request.messages, ...repairMessages],
      });
      const secondResult = evaluate(second);
      if (secondResult.ok) {
        logger.info({ promptId: prompt.id }, 'LLM structured output repaired');
        return {
          data: secondResult.data,
          usage: sum(first.usage, second.usage),
          repaired: true,
          llmCallId: second.callId,
        };
      }
      logger.warn(
        { promptId: prompt.id, promptVersion: prompt.version },
        'LLM structured output invalid after repair',
      );
      throw new LlmUnusableAnswerError();
    },

    /**
     * Streams text deltas, then a final `done` chunk with the full text and usage (F07-S5).
     * The call is recorded when the stream ends, fails, or the consumer stops early.
     */
    async *stream<TInput>(
      ctx: LlmCallContext,
      promptId: string,
      rawInput: TInput,
      options: GenerateOptions = {},
    ): AsyncGenerator<StreamChunk> {
      const { prompt, input } = resolve<TInput, unknown>(promptId, rawInput, options.version);
      const request = buildRequest(prompt, input, options);
      await checkBudget(ctx.orgId);
      const startedAt = performance.now();
      let finished = false;
      // What a cut-off or failed stream has already consumed, so it still counts against the
      // org's budget: the provider's latest usage, and the text streamed so far.
      let reported: LlmUsage | null = null;
      let streamedChars = 0;
      try {
        for await (const event of provider.stream(request)) {
          if (event.type === 'usage') {
            reported = event.usage;
            continue;
          }
          if (event.type === 'text') {
            streamedChars += event.text.length;
            yield event;
            continue;
          }
          const { response } = event;
          finished = true;
          const refused = response.stopReason === 'refusal';
          const llmCallId = await record(ctx, prompt, response.model, startedAt, {
            usage: response.usage,
            ...(refused ? { errorCode: 'refusal' } : {}),
          });
          if (refused) throw new LlmRefusedError();
          yield {
            type: 'done',
            llmCallId,
            text: response.text,
            stopReason: response.stopReason,
            truncated: response.stopReason === 'max_tokens',
            usage: response.usage,
          };
        }
      } catch (err) {
        if (!finished) {
          finished = true;
          // A failure before the model started (e.g. 529) consumed nothing; after, it did.
          const started = reported !== null || streamedChars > 0;
          await record(ctx, prompt, request.model, startedAt, {
            errorCode: errorCode(err),
            ...(started ? { usage: consumedUsage(request, reported, streamedChars) } : {}),
          });
        }
        throw toAppError(err);
      } finally {
        // Consumer stopped early (e.g. the client disconnected): still record the attempt.
        if (!finished) {
          // The request was sent, so count it even if the provider had not reported usage yet.
          await record(ctx, prompt, request.model, startedAt, {
            errorCode: 'aborted',
            usage: consumedUsage(request, reported, streamedChars),
          });
        }
      }
    },
  };
}

export type LlmService = ReturnType<typeof createLlmService>;

/** Rough token count for budget purposes (~4 characters per token). */
function estimateTokens(chars: number): number {
  return Math.ceil(chars / 4);
}

/**
 * Usage of a stream that did not finish: the provider's last report, with output at least the
 * text already streamed; if the provider reported nothing yet, the input is estimated from the
 * request. Over-counting a little is safer for the budget than counting nothing.
 */
export function consumedUsage(
  request: LlmRequest,
  reported: LlmUsage | null,
  streamedChars: number,
): LlmUsage {
  const outputTokens = Math.max(reported?.outputTokens ?? 0, estimateTokens(streamedChars));
  if (reported) return { ...reported, outputTokens };
  const requestChars =
    request.system.reduce((n, block) => n + block.text.length, 0) +
    request.messages.reduce(
      (n, m) => n + (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)).length,
      0,
    );
  return {
    inputTokens: estimateTokens(requestChars),
    outputTokens,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  };
}
