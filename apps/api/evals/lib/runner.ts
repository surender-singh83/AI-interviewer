import type { AppConfig } from '../../src/config';
import type { Logger } from '../../src/lib/logger';
import { createFakeLlmProvider } from '../../src/modules/llm/llm.fake';
import { createLlmService } from '../../src/modules/llm/llm.service';
import type { LlmProvider, LlmUsage } from '../../src/modules/llm/llm.types';
import type { PromptRegistry } from '../../src/modules/llm/prompt.registry';

import type { CaseResult, EvalSuite, SuiteReport, SuiteSummary } from './types';

/** Eval calls are billed to a fixed demo organisation id; nothing is written to the database. */
export const EVAL_ORG_ID = '00000000-0000-4000-8000-00000000e7a1';

const zeroUsage = (): LlmUsage => ({
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
});

function addUsage(total: LlmUsage, add: LlmUsage): void {
  total.inputTokens += add.inputTokens;
  total.outputTokens += add.outputTokens;
  total.cacheReadTokens += add.cacheReadTokens;
  total.cacheWriteTokens += add.cacheWriteTokens;
}

/** Wraps a provider so every call's usage (including repair turns) adds up into `total`. */
function countingProvider(inner: LlmProvider, total: LlmUsage): LlmProvider {
  return {
    async complete(request) {
      const response = await inner.complete(request);
      addUsage(total, response.usage);
      return response;
    },
    async *stream(request) {
      for await (const event of inner.stream(request)) {
        if (event.type === 'done') addUsage(total, event.response.usage);
        yield event;
      }
    },
  };
}

export interface RunSuiteOptions {
  suite: EvalSuite;
  registry: PromptRegistry;
  config: Pick<AppConfig, 'llm'>;
  logger: Logger;
  /** The real provider; omit for an offline run with the suite's fake replies. */
  provider?: LlmProvider;
  /** Only run cases whose id contains this text. */
  filter?: string;
  now?: () => Date;
  onCase?: (result: CaseResult) => void;
}

/**
 * Runs every case one after another (keeps rate limits and cost predictable). A case that throws
 * is recorded with its error and the run continues.
 */
export async function runSuite({
  suite,
  registry,
  config,
  logger,
  provider,
  filter,
  now = () => new Date(),
  onCase,
}: RunSuiteOptions): Promise<SuiteReport> {
  const startedAt = now();
  const cases = suite.cases.filter((c) => !filter || suite.caseId(c).includes(filter));
  const results: CaseResult[] = [];

  for (const c of cases) {
    const usage = zeroUsage();
    let inner = provider;
    if (!inner) {
      const fake = createFakeLlmProvider();
      suite.fake(c, fake);
      inner = fake;
    }
    const llm = createLlmService({
      provider: countingProvider(inner, usage),
      registry,
      usage: { record: async () => {}, tokensSince: async () => 0 },
      config,
      logger,
      now,
    });

    const t0 = performance.now();
    let result: CaseResult;
    try {
      const outcome = await suite.run(llm, c);
      result = {
        caseId: suite.caseId(c),
        title: suite.caseTitle(c),
        ...outcome,
        usage,
        latencyMs: 0,
      };
    } catch (err) {
      result = {
        caseId: suite.caseId(c),
        title: suite.caseTitle(c),
        error: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
        usage,
        latencyMs: 0,
      };
    }
    result.latencyMs = Math.round(performance.now() - t0);
    results.push(result);
    onCase?.(result);
  }

  return {
    suiteId: suite.id,
    description: suite.description,
    mode: provider ? 'real' : 'fake',
    startedAt: startedAt.toISOString(),
    durationMs: now().getTime() - startedAt.getTime(),
    prompts: suite.promptIds.map((id) => {
      const prompt = registry.get(id);
      return { id, version: prompt.version, model: config.llm.models[prompt.model] };
    }),
    summary: summarize(results),
    cases: results,
  };
}

const round = (n: number, digits = 3) => Math.round(n * 10 ** digits) / 10 ** digits;

export function summarize(results: CaseResult[]): SuiteSummary {
  const ran = results.filter((r) => !r.error);
  const checkTotals = new Map<string, { passed: number; total: number }>();
  const metricTotals = new Map<string, { sum: number; total: number }>();
  const usage = zeroUsage();

  for (const r of results) addUsage(usage, r.usage);
  for (const r of ran) {
    for (const check of r.checks ?? []) {
      const t = checkTotals.get(check.name) ?? { passed: 0, total: 0 };
      t.total += 1;
      if (check.passed) t.passed += 1;
      checkTotals.set(check.name, t);
    }
    for (const [name, value] of Object.entries(r.metrics ?? {})) {
      const t = metricTotals.get(name) ?? { sum: 0, total: 0 };
      t.sum += value;
      t.total += 1;
      metricTotals.set(name, t);
    }
  }

  return {
    cases: results.length,
    errored: results.length - ran.length,
    // `completed` counts errored cases as failures, so an error can never hide a regression.
    checkPassRates: {
      completed: results.length ? round(ran.length / results.length) : 0,
      ...Object.fromEntries([...checkTotals].map(([name, t]) => [name, round(t.passed / t.total)])),
    },
    metricMeans: Object.fromEntries(
      [...metricTotals].map(([name, t]) => [name, round(t.sum / t.total)]),
    ),
    usage,
  };
}
