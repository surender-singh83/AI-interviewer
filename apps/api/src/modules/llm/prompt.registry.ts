import type { z } from 'zod';

import type { LlmTextBlock, ModelRole } from './llm.types';

/**
 * A versioned prompt (F07-S2). Each version lives in its own file, `prompts/<id>/v<N>.ts`, and
 * is never edited once in use: behaviour changes ship as a new version.
 */
export interface PromptDefinition<TInput = unknown, TOutput = unknown> {
  id: string;
  version: number;
  /** Which configured model to use (resolved from env, see `config.llm.models`). */
  model: ModelRole;
  /** Feature name recorded with every call, for usage reporting. */
  feature: string;
  maxTokens: number;
  temperature?: number;
  /** Validates the caller's input before anything is sent. */
  inputSchema: z.ZodType<TInput>;
  /** System prompt. Long, stable instructions should be cached. */
  system: string;
  /** Stable per-input context (e.g. job details) sent as a cached system block. */
  buildContext?: (input: TInput) => string | null;
  /** The user turn for this input. Wrap user-supplied text with `untrusted()`. */
  buildUser: (input: TInput) => string;
  /**
   * For structured prompts: the result schema. The model answers through a tool whose input
   * schema is generated from it, and the answer is validated with it.
   */
  output?: { schema: z.ZodType<TOutput>; toolName: string; toolDescription: string };
}

export function definePrompt<TInput, TOutput = never>(
  prompt: PromptDefinition<TInput, TOutput>,
): PromptDefinition<TInput, TOutput> {
  return prompt;
}

/** System blocks for a request: the instructions (cached) plus optional cached context. */
export function systemBlocks<TInput>(
  prompt: PromptDefinition<TInput, unknown>,
  input: TInput,
): LlmTextBlock[] {
  const blocks: LlmTextBlock[] = [{ text: prompt.system, cache: true }];
  const context = prompt.buildContext?.(input);
  if (context) blocks.push({ text: context, cache: true });
  return blocks;
}

export class UnknownPromptError extends Error {
  constructor(id: string, version?: number) {
    super(`Unknown prompt ${id}${version === undefined ? '' : ` v${version}`}`);
    this.name = 'UnknownPromptError';
  }
}

/** Lookup of prompts by id and version. Without a version, the highest one is returned. */
export function createPromptRegistry(prompts: PromptDefinition<never, unknown>[]) {
  const byId = new Map<string, Map<number, PromptDefinition<never, unknown>>>();
  for (const prompt of prompts) {
    const versions = byId.get(prompt.id) ?? new Map();
    if (versions.has(prompt.version)) {
      throw new Error(`Duplicate prompt ${prompt.id} v${prompt.version}`);
    }
    versions.set(prompt.version, prompt);
    byId.set(prompt.id, versions);
  }

  return {
    get<TInput = unknown, TOutput = unknown>(
      id: string,
      version?: number,
    ): PromptDefinition<TInput, TOutput> {
      const versions = byId.get(id);
      if (!versions) throw new UnknownPromptError(id, version);
      const v = version ?? Math.max(...versions.keys());
      const prompt = versions.get(v);
      if (!prompt) throw new UnknownPromptError(id, version);
      return prompt as unknown as PromptDefinition<TInput, TOutput>;
    },
    list(): { id: string; version: number }[] {
      return [...byId.values()].flatMap((versions) =>
        [...versions.values()].map((p) => ({ id: p.id, version: p.version })),
      );
    },
  };
}

export type PromptRegistry = ReturnType<typeof createPromptRegistry>;
