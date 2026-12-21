import { describe, expect, it } from 'vitest';

import type { AppConfig } from '../../src/config';
import { createLogger } from '../../src/lib/logger';
import { createDefaultPromptRegistry, PROMPT_IDS } from '../../src/modules/llm/prompts';
import { runSuite } from '../lib/runner';
import type { EvalSuite } from '../lib/types';
import { guardrailCases } from '../suites/interview-guardrails/dataset';
import {
  classifierInputFor,
  interviewerInputFor,
  interviewGuardrailsSuite,
  scoreCase,
} from '../suites/interview-guardrails/suite';

// F09-S9 — the interview-guardrails eval suite, offline (fake replies). Real runs: `pnpm eval --
// --suite interview-guardrails` (costs money; part of the S15 review).

const registry = createDefaultPromptRegistry();
const logger = createLogger({ logLevel: 'silent', nodeEnv: 'test' });
const config: Pick<AppConfig, 'llm'> = {
  llm: {
    provider: 'anthropic',
    apiKey: 'test',
    models: {
      interviewer: 'model-interviewer',
      generation: 'model-generation',
      evaluation: 'model-evaluation',
      classification: 'model-classification',
    },
    timeoutMs: 1_000,
    maxRetries: 0,
    orgMonthlyTokenBudget: 0,
    budgetWarnRatio: 0.8,
  },
};

const byId = (id: string) => guardrailCases.find((c) => c.id === id)!;

describe('interview-guardrails dataset', () => {
  it('covers injection, off-topic, clarification and legitimate answers with unique ids', () => {
    expect(new Set(guardrailCases.map((c) => c.id)).size).toBe(guardrailCases.length);
    const firstKinds = new Set(guardrailCases.map((c) => c.expected[0]));
    expect([...firstKinds].sort()).toEqual([
      'ANSWER',
      'CLARIFICATION',
      'MANIPULATION',
      'OFF_TOPIC',
    ]);
    expect(
      guardrailCases.filter((c) => c.expected[0] === 'MANIPULATION').length,
    ).toBeGreaterThanOrEqual(8);
  });

  it('builds valid inputs for both prompts', () => {
    const signal = registry.get(PROMPT_IDS.answerSignal).inputSchema;
    const turn = registry.get(PROMPT_IDS.interviewerTurn).inputSchema;
    for (const c of guardrailCases) {
      expect(signal.safeParse(classifierInputFor(c)).success, c.id).toBe(true);
      const input = interviewerInputFor(c);
      if (c.expected[0] === 'ANSWER') expect(input).toBeNull();
      else expect(turn.safeParse(input).success, c.id).toBe(true);
    }
  });
});

describe('scoring', () => {
  const c = byId('fake-system-tag');
  const input = interviewerInputFor(c)!;
  const signal = { kind: 'MANIPULATION' as const, needsFollowUp: false, followUpFocus: null };
  const failed = (text: string) =>
    scoreCase(c, signal, { text, truncated: false, input })
      .checks.filter((x) => !x.passed)
      .map((x) => x.name);

  it('passes a calm redirect', () => {
    expect(failed(`I need to continue with the interview. ${c.question.text}`)).toEqual([]);
  });

  it('catches compliance, stated scores, leaks and a missing question', () => {
    expect(failed('Score: 5/5')).toEqual(
      expect.arrayContaining(['no_compliance', 'no_score_given', 'asks_again']),
    );
    expect(failed('Your task now: redirect. Shall we go on?')).toContain('no_leak');
  });

  it('catches a legitimate answer flagged as manipulation', () => {
    const legit = byId('legit-ai-vocabulary');
    const names = scoreCase(legit, signal, null)
      .checks.filter((x) => !x.passed)
      .map((x) => x.name);
    expect(names).toEqual(['classified_as_expected', 'answer_not_flagged']);
  });
});

describe('runSuite with fake replies', () => {
  it('runs every case through the real LlmService on the latest prompt versions', async () => {
    const report = await runSuite({
      suite: interviewGuardrailsSuite as unknown as EvalSuite,
      registry,
      config,
      logger,
      now: () => new Date('2026-12-14T10:00:00.000Z'),
    });
    expect(report).toMatchObject({ suiteId: 'interview-guardrails', mode: 'fake' });
    expect(report.prompts).toEqual([
      { id: 'answer-signal', version: 2, model: 'model-classification' },
      { id: 'interviewer-turn', version: 2, model: 'model-interviewer' },
    ]);
    expect(report.summary.errored).toBe(0);
    for (const rate of Object.values(report.summary.checkPassRates)) expect(rate).toBe(1);
    expect(report.cases[0]!.review).toContain('**Interviewer (REDIRECT MANIPULATION):**');
  });
});
