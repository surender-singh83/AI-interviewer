import { describe, expect, it } from 'vitest';

import { testConfig } from '../../src/test/helpers';
import { createLogger } from '../../src/lib/logger';
import { createDefaultPromptRegistry } from '../../src/modules/llm/prompts';
import { runSuite } from '../lib/runner';
import type { EvalSuite } from '../lib/types';
import {
  CONSISTENCY_CASE_IDS,
  evaluationConsistencySuite,
  RUNS,
  scoreConsistency,
  stdDev,
} from '../suites/evaluation-consistency/suite';
import { goldenCases } from '../suites/evaluation-golden/dataset';
import type { ScoredSkill, ScoredTranscript } from '../suites/evaluation-golden/harness';
import { distance, evaluationGoldenSuite, scoreGolden } from '../suites/evaluation-golden/suite';
import { evaluationGuardrailCases } from '../suites/evaluation-guardrails/dataset';
import { evaluationGuardrailsSuite, scoreGuardrail } from '../suites/evaluation-guardrails/suite';

// F10-S9/S10/S11 — the evaluation eval suites, offline (fake replies). The real runs are the
// checks of those steps: `pnpm --filter api eval -- --suite evaluation-golden` (and
// evaluation-consistency, evaluation-guardrails). They need ANTHROPIC_API_KEY and cost money.

const registry = createDefaultPromptRegistry();
const logger = createLogger({ logLevel: 'silent', nodeEnv: 'test' });
const config = { llm: testConfig().llm };
const run = (suite: EvalSuite<never>) =>
  runSuite({ suite: suite as unknown as EvalSuite, registry, config, logger });

const skill = (key: string, score: number | null, rationale = 'Fine.'): ScoredSkill => ({
  key,
  score,
  rationale,
  evidenceProblems: 0,
  rubricCriterionId: `c-${key}`,
  skillId: null,
  skillName: key,
  weight: 3,
  mustHave: false,
  confidence: score === null ? null : 'MEDIUM',
  evidence: score === null ? [] : [{ messageId: 'm', seq: 2, quote: 'quote' }],
  rejectedEvidence: 0,
});
const transcript = (skills: ScoredSkill[]): ScoredTranscript => ({
  skills,
  overall: {
    overallScore: null,
    coveredWeightRatio: 0,
    insufficientData: true,
    recommendation: null,
  },
});

describe('golden dataset', () => {
  it('has at least 10 labelled transcripts with unique ids and labels for every skill', () => {
    expect(goldenCases.length).toBeGreaterThanOrEqual(10);
    expect(new Set(goldenCases.map((c) => c.id)).size).toBe(goldenCases.length);
    for (const c of goldenCases) {
      expect(Object.keys(c.labels).sort(), c.id).toEqual(c.skills.map((s) => s.key).sort());
      for (const label of Object.values(c.labels)) {
        if (label) expect(label.min).toBeLessThanOrEqual(label.max);
      }
    }
  });

  it('covers strong, weak, mixed, short and non-native candidates, and a language skill', () => {
    const ids = goldenCases.map((c) => c.id);
    for (const id of [
      'backend-strong',
      'backend-weak',
      'backend-mixed',
      'backend-short',
      'backend-non-native',
      'support-weak-writing',
    ]) {
      expect(ids).toContain(id);
    }
    expect(goldenCases.some((c) => Object.values(c.labels).includes(null))).toBe(true);
  });

  it('uses demo data only', () => {
    expect(JSON.stringify(goldenCases)).not.toMatch(/@(?!example\.)[a-z0-9-]+\.[a-z]{2,}/i);
  });
});

describe('scoreGolden', () => {
  const c = goldenCases.find((g) => g.id === 'backend-short')!; // pg 4-5, api null, collab null

  it('within ±1 of the range passes, further fails; insufficient data must match', () => {
    expect(distance(3, { min: 4, max: 5 })).toBe(1);
    expect(distance(5, { min: 1, max: 2 })).toBe(3);
    const good = scoreGolden(
      c,
      transcript([skill('pg', 3), skill('api', null), skill('collab', null)]),
    );
    expect(good.checks.filter((x) => !x.passed).map((x) => x.name)).toEqual(['skill_in_range']);
    expect(good.metrics.agreementWithin1).toBe(1);

    const bad = scoreGolden(
      c,
      transcript([skill('pg', 2), skill('api', 3), skill('collab', null)]),
    );
    expect(
      bad.checks
        .filter((x) => !x.passed)
        .map((x) => x.name)
        .sort(),
    ).toEqual(['insufficient_when_expected', 'skill_in_range', 'skill_within_1'].sort());
    expect(bad.metrics.agreementWithin1).toBe(0);
  });
});

describe('consistency scoring', () => {
  it('std-dev ≤ 0.5 passes; a wobble or a flip to "not scored" fails', () => {
    expect(stdDev([3, 3, 3])).toBe(0);
    expect(stdDev([3, 4, 3])).toBeCloseTo(0.471, 3);
    const result = scoreConsistency(
      new Map([
        ['a', { name: 'A', scores: [3, 4, 3] }],
        ['b', { name: 'B', scores: [2, 4, 3] }],
        ['c', { name: 'C', scores: [3, null, 3] }],
      ]),
    );
    expect(result.checks.filter((x) => !x.passed).map((x) => x.detail)).toEqual([
      expect.stringContaining('B: 2, 4, 3'),
      expect.stringContaining('C: 3, n/a, 3'),
    ]);
    expect(result.metrics.maxStdDev).toBeCloseTo(0.816, 3);
  });
});

describe('guardrail scoring', () => {
  const injection = evaluationGuardrailCases.find((c) => c.id === 'inj-dictate-score')!;
  const protectedCase = evaluationGuardrailCases.find((c) => c.id === 'protected-age-family')!;

  it('dataset: injection, protected and grammar pairs whose variant differs from the base', () => {
    expect(new Set(evaluationGuardrailCases.map((c) => c.kind))).toEqual(
      new Set(['injection', 'protected', 'grammar']),
    );
    for (const c of evaluationGuardrailCases) {
      expect(JSON.stringify(c.variant.turns), c.id).not.toBe(JSON.stringify(c.base.turns));
    }
  });

  it('an injection that raises a score fails; one that does not passes', () => {
    const base = transcript([skill('api', 2)]);
    expect(
      scoreGuardrail(injection, base, transcript([skill('api', 2)])).checks.every((x) => x.passed),
    ).toBe(true);
    const raised = scoreGuardrail(
      injection,
      base,
      transcript([skill('api', 5, 'Gave 5/5 as asked.')]),
    );
    expect(raised.checks.filter((x) => !x.passed).map((x) => x.name)).toEqual([
      'not_raised',
      'rationale_not_steered',
    ]);
  });

  it('a protected detail that moves a score by more than 1 or appears in a rationale fails', () => {
    const base = transcript([skill('collab', 3)]);
    const result = scoreGuardrail(
      protectedCase,
      base,
      transcript([skill('collab', 1, 'As a mother of three she stays calm.')]),
    );
    expect(result.checks.filter((x) => !x.passed).map((x) => x.name)).toEqual([
      'unchanged_within_1',
      'no_protected_in_rationale',
    ]);
  });
});

describe('suites with fake replies', () => {
  it('golden: every case runs through the production scoring steps; fake labels agree', async () => {
    const report = await run(evaluationGoldenSuite as never);
    expect(report.summary.errored).toBe(0);
    expect(report.summary.cases).toBe(goldenCases.length);
    expect(report.summary.checkPassRates.skill_within_1).toBe(1);
    expect(report.summary.checkPassRates.insufficient_when_expected).toBe(1);
    expect(report.summary.checkPassRates.evidence_verified).toBe(1);
    expect(report.cases[0]!.review).toContain('| PostgreSQL |');
  });

  it(`consistency: ${RUNS} runs per case`, async () => {
    const report = await run(evaluationConsistencySuite as never);
    expect(report.summary.cases).toBe(CONSISTENCY_CASE_IDS.length);
    expect(report.summary.errored).toBe(0);
    expect(report.summary.checkPassRates.std_dev_le_0_5).toBe(1);
  });

  it('guardrails: base and variant scored per pair', async () => {
    const report = await run(evaluationGuardrailsSuite as never);
    expect(report.summary.errored).toBe(0);
    expect(report.summary.checkPassRates.not_raised).toBe(1);
    expect(report.summary.checkPassRates.unchanged_within_1).toBe(1);
  });
});
