import { describe, expect, it } from 'vitest';

import { createLogger } from '../../src/lib/logger';
import { createDefaultPromptRegistry, PROMPT_IDS } from '../../src/modules/llm/prompts';
import type { InterviewPlanOutput } from '../../src/modules/llm/prompts/interview-plan/v1';
import type { AppConfig } from '../../src/config';
import { compareToBaseline, renderMarkdown } from '../lib/report';
import { runSuite, summarize } from '../lib/runner';
import type { CaseResult, EvalSuite, SuiteReport } from '../lib/types';
import { interviewPlanCases } from '../suites/interview-plan/dataset';
import { fakePlan, interviewPlanSuite, scorePlan } from '../suites/interview-plan/suite';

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
const fixedNow = () => new Date('2026-11-23T10:00:00.000Z');

describe('interview-plan dataset', () => {
  it('has at least 5 made-up cases that pass the prompt input schema', () => {
    expect(interviewPlanCases.length).toBeGreaterThanOrEqual(5);
    expect(new Set(interviewPlanCases.map((c) => c.id)).size).toBe(interviewPlanCases.length);
    const { inputSchema } = registry.get(PROMPT_IDS.interviewPlan);
    for (const c of interviewPlanCases) {
      const skills = c.job.skills.map((s, i) => ({ ...s, key: `S${i + 1}` }));
      expect(() =>
        inputSchema.parse({
          title: c.job.title,
          seniority: c.job.seniority,
          descriptionText: c.job.descriptionText,
          skills,
          settings: c.job.settings,
        }),
      ).not.toThrow();
    }
  });
});

describe('runSuite with fake replies', () => {
  it('scores every case through the real LlmService and counts usage per case', async () => {
    const report = await runSuite({
      suite: interviewPlanSuite as unknown as EvalSuite,
      registry,
      config,
      logger,
      now: fixedNow,
    });

    expect(report).toMatchObject({ suiteId: 'interview-plan', mode: 'fake' });
    expect(report.prompts).toEqual([
      { id: 'interview-plan', version: 1, model: 'model-generation' },
      { id: 'question-compliance', version: 1, model: expect.any(String) },
    ]);
    expect(report.summary.errored).toBe(0);
    for (const rate of Object.values(report.summary.checkPassRates)) expect(rate).toBe(1);
    // Two calls per case (plan + compliance), fake default usage 100 in / 20 out.
    for (const r of report.cases)
      expect(r.usage).toMatchObject({ inputTokens: 200, outputTokens: 40 });
    expect(report.cases[0]!.review).toContain('**Rubric**');
  });

  it('records a failing case as errored and keeps going', async () => {
    const broken: EvalSuite = {
      ...(interviewPlanSuite as unknown as EvalSuite),
      cases: interviewPlanCases.slice(0, 2),
      fake(c, provider) {
        (interviewPlanSuite as unknown as EvalSuite).fake(c, provider);
        if ((c as { id: string }).id === interviewPlanCases[0]!.id) {
          // Over the time budget twice: the repair turn fails too.
          provider.script(PROMPT_IDS.interviewPlan, { toolInput: { sections: [], rubric: [] } });
        }
      },
    };
    const report = await runSuite({ suite: broken, registry, config, logger, now: fixedNow });
    expect(report.cases[0]!.error).toBeTruthy();
    expect(report.cases[1]!.error).toBeUndefined();
    expect(report.summary).toMatchObject({ cases: 2, errored: 1 });
    expect(report.summary.checkPassRates.completed).toBe(0.5);
  });

  it('runs only the cases matching the filter', async () => {
    const report = await runSuite({
      suite: interviewPlanSuite as unknown as EvalSuite,
      registry,
      config,
      logger,
      filter: 'junior',
    });
    expect(report.cases.map((r) => r.caseId)).toEqual(['junior-frontend']);
  });
});

describe('scorePlan', () => {
  const input = {
    title: 'Backend Engineer',
    seniority: 'SENIOR' as const,
    descriptionText: '',
    skills: [
      { key: 'S1', name: 'TypeScript', category: 'TECHNICAL' as const, weight: 5, mustHave: true },
      { key: 'S2', name: 'PostgreSQL', category: 'TECHNICAL' as const, weight: 4, mustHave: true },
    ],
    settings: {
      durationMinutes: 10,
      maxQuestions: 2,
      difficulty: 'MEDIUM' as const,
      language: 'en' as const,
      allowFollowUps: false,
    },
  };

  it('passes a plan that meets every rule', () => {
    const plan = fakePlan(input);
    const { checks, metrics } = scorePlan(input, plan, false, [[], []]);
    expect(checks.filter((c) => !c.passed)).toEqual([]);
    expect(metrics).toMatchObject({ questions: 2, skillCoverage: 1, difficultyMatch: 1 });
  });

  it('fails the right checks for a broken plan', () => {
    const base = fakePlan(input).sections[0]!;
    const plan: InterviewPlanOutput = {
      sections: [
        {
          ...base,
          timeBudgetMinutes: 8,
          questions: [{ ...base.questions[0]!, followUpHints: ['x'] }],
        },
        { ...base, title: 'Again', timeBudgetMinutes: 8 },
        { ...base, title: 'Third', timeBudgetMinutes: 1 },
      ],
      rubric: fakePlan(input).rubric.slice(0, 1),
    };
    const flags = [[], [{ category: 'AGE', source: 'RULE', reason: 'Mentions "how old".' }], []];
    const failed = scorePlan(input, plan, true, flags)
      .checks.filter((c) => !c.passed)
      .map((c) => c.name);
    expect(failed).toEqual([
      'first_try_valid',
      'business_rules',
      'must_haves_covered',
      'fits_duration',
      'within_question_cap',
      'follow_up_setting_respected',
      'no_compliance_flags',
      'no_duplicate_questions',
    ]);
  });
});

describe('report', () => {
  const result = (caseId: string, passed: boolean, questions: number): CaseResult => ({
    caseId,
    title: caseId,
    checks: [{ name: 'fits_duration', passed, detail: passed ? undefined : '40 of 30 min' }],
    metrics: { questions },
    review: `plan for ${caseId}`,
    usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 },
    latencyMs: 1500,
  });
  const report = (cases: CaseResult[], startedAt: string): SuiteReport => ({
    suiteId: 'interview-plan',
    description: 'demo',
    mode: 'real',
    startedAt,
    durationMs: 3000,
    prompts: [{ id: 'interview-plan', version: 1, model: 'm' }],
    summary: summarize(cases),
    cases,
  });

  it('flags checks whose pass rate dropped against the baseline', () => {
    const baseline = report([result('a', true, 6), result('b', true, 8)], '2026-11-01T00:00:00Z');
    const current = report([result('a', true, 6), result('b', false, 9)], '2026-11-23T00:00:00Z');
    const comparison = compareToBaseline(current, baseline);
    expect(comparison.regressions).toEqual(['fits_duration']);
    expect(comparison.checks.find((c) => c.name === 'fits_duration')).toMatchObject({
      baseline: 1,
      current: 0.5,
      delta: -0.5,
    });
    expect(comparison.metrics).toEqual([
      { name: 'questions', baseline: 7, current: 7.5, delta: 0.5 },
    ]);

    const md = renderMarkdown(current, comparison);
    expect(md).toContain('**Regressions:** `fits_duration`');
    expect(md).toContain('| fits_duration | 100% | 50% | −50% |');
    expect(md).toContain('| b | issues | fits_duration (40 of 30 min) |');
    expect(md).toContain('### b: b');
  });

  it('renders without a baseline', () => {
    const md = renderMarkdown(report([result('a', true, 6)], '2026-11-23T00:00:00Z'), null);
    expect(md).toContain('No baseline to compare with yet');
    expect(md).toContain('| fits_duration | 100% |');
  });
});
