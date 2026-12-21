import type { FakeLlmProvider } from '../../src/modules/llm/llm.fake';
import type { LlmService } from '../../src/modules/llm/llm.service';
import type { LlmUsage } from '../../src/modules/llm/llm.types';

// LLM eval harness types (F13-S8). An eval suite runs one prompt (or a chain of prompts) against a
// dataset of made-up cases through the real LlmService and scores each answer in code.

/** A pass/fail rule for one case. The pass rate per check is what baselines compare. */
export interface EvalCheck {
  name: string;
  passed: boolean;
  /** Why it failed, in a few words (shown in the report). */
  detail?: string;
}

/** What a suite returns for one case. */
export interface CaseOutcome {
  checks: EvalCheck[];
  /** Numeric measurements (averaged across cases in the summary). */
  metrics: Record<string, number>;
  /** Markdown for the human reviewer: the generated output in readable form. */
  review: string;
}

export interface CaseResult extends Partial<CaseOutcome> {
  caseId: string;
  title: string;
  /** Set when the case could not be scored (provider error, repair failed, …). */
  error?: string;
  usage: LlmUsage;
  latencyMs: number;
}

export interface EvalSuite<TCase = unknown> {
  id: string;
  description: string;
  /** Prompts the suite exercises; their versions are written into the report. */
  promptIds: readonly string[];
  cases: readonly TCase[];
  caseId(c: TCase): string;
  caseTitle(c: TCase): string;
  run(llm: LlmService, c: TCase): Promise<CaseOutcome>;
  /** Offline replies for `--fake` runs and unit tests: makes the harness testable without a key. */
  fake(c: TCase, provider: FakeLlmProvider): void;
}

export interface SuiteSummary {
  cases: number;
  errored: number;
  /** Pass rate (0 … 1) per check name, over the cases that ran. */
  checkPassRates: Record<string, number>;
  /** Mean per metric, over the cases that ran. */
  metricMeans: Record<string, number>;
  usage: LlmUsage;
}

export interface SuiteReport {
  suiteId: string;
  description: string;
  mode: 'real' | 'fake';
  startedAt: string;
  durationMs: number;
  prompts: { id: string; version: number; model: string }[];
  summary: SuiteSummary;
  cases: CaseResult[];
}

export interface Comparison {
  baselineStartedAt: string;
  baselinePrompts: SuiteReport['prompts'];
  checks: { name: string; baseline: number | null; current: number; delta: number | null }[];
  metrics: { name: string; baseline: number | null; current: number; delta: number | null }[];
  /** Checks whose pass rate dropped. */
  regressions: string[];
}
