import type { FakeLlmProvider } from '../../../src/modules/llm/llm.fake';
import type { LlmService } from '../../../src/modules/llm/llm.service';
import { PROMPT_IDS } from '../../../src/modules/llm/prompts';
import type { CaseOutcome, EvalCheck, EvalSuite } from '../../lib/types';
import { goldenCases, type GoldenCase } from '../evaluation-golden/dataset';
import { scoreLabel, scoreTranscript, scriptFakeScores } from '../evaluation-golden/harness';

// F10-S10 — consistency: the same transcript scored RUNS times; per skill, the standard deviation
// of the scores must be ≤ 0.5 (and a skill must not flip between scored and not scored).

export const RUNS = 3;
export const MAX_STD_DEV = 0.5;

/** Transcripts with mid-range answers, where scores are most likely to wobble. */
export const CONSISTENCY_CASE_IDS = [
  'backend-mixed',
  'backend-honest-gaps',
  'support-mid',
  'support-weak-writing',
];

const check = (name: string, passed: boolean, detail?: string): EvalCheck =>
  passed ? { name, passed } : { name, passed, detail };

/** Population standard deviation. */
export function stdDev(values: number[]): number {
  if (values.length === 0) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return Math.sqrt(values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length);
}

export function scoreConsistency(runs: Map<string, { name: string; scores: (number | null)[] }>) {
  const checks: EvalCheck[] = [];
  const deviations: number[] = [];
  for (const { name, scores } of runs.values()) {
    const scored = scores.filter((s): s is number => s !== null);
    const stable = scored.length === 0 || scored.length === scores.length;
    checks.push(
      check('scored_every_run_or_none', stable, `${name}: ${scores.map(scoreLabel).join(', ')}`),
    );
    if (scored.length === scores.length && scored.length > 0) {
      const sd = stdDev(scored);
      deviations.push(sd);
      checks.push(
        check(
          'std_dev_le_0_5',
          sd <= MAX_STD_DEV,
          `${name}: ${scores.join(', ')} (sd ${sd.toFixed(2)})`,
        ),
      );
    }
  }
  return {
    checks,
    metrics: {
      maxStdDev: deviations.length ? Math.max(...deviations) : 0,
      meanStdDev: deviations.length ? deviations.reduce((a, b) => a + b, 0) / deviations.length : 0,
    },
  };
}

export const evaluationConsistencySuite: EvalSuite<GoldenCase> = {
  id: 'evaluation-consistency',
  description: `F10-S10 consistency: each transcript scored ${RUNS}× by skill-score; per-skill std-dev must be ≤ ${MAX_STD_DEV}.`,
  promptIds: [PROMPT_IDS.skillScore],
  cases: goldenCases.filter((c) => CONSISTENCY_CASE_IDS.includes(c.id)),
  caseId: (c) => c.id,
  caseTitle: (c) => c.purpose,

  async run(llm: LlmService, c: GoldenCase): Promise<CaseOutcome> {
    const runs = new Map<string, { name: string; scores: (number | null)[] }>();
    for (let i = 0; i < RUNS; i += 1) {
      const result = await scoreTranscript(llm, c);
      for (const s of result.skills) {
        const entry = runs.get(s.key) ?? { name: s.skillName, scores: [] };
        entry.scores.push(s.score);
        runs.set(s.key, entry);
      }
    }
    const review = [
      `_${c.purpose}_`,
      '',
      '| Skill | Scores |',
      '|---|---|',
      ...[...runs.values()].map((r) => `| ${r.name} | ${r.scores.map(scoreLabel).join(', ')} |`),
    ].join('\n');
    return { ...scoreConsistency(runs), review };
  },

  fake(c: GoldenCase, provider: FakeLlmProvider) {
    scriptFakeScores(c, provider);
  },
};
