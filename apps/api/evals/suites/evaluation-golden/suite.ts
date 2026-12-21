import type { FakeLlmProvider } from '../../../src/modules/llm/llm.fake';
import type { LlmService } from '../../../src/modules/llm/llm.service';
import { PROMPT_IDS } from '../../../src/modules/llm/prompts';
import type { CaseOutcome, EvalCheck, EvalSuite } from '../../lib/types';

import { goldenCases, type GoldenCase } from './dataset';
import { scoreLabel, scoreTranscript, scriptFakeScores, type ScoredTranscript } from './harness';

// F10-S9 — golden set: agreement of AI skill scores with the expected (human) ranges. The S9
// target: the `skill_within_1` pass rate (one check per labelled skill) is ≥ 0.80.

export const GOLDEN_AGREEMENT_TARGET = 0.8;

const check = (name: string, passed: boolean, detail?: string): EvalCheck =>
  passed ? { name, passed } : { name, passed, detail };

/** Distance from a score to a range (0 inside it). */
export const distance = (score: number, range: { min: number; max: number }) =>
  score < range.min ? range.min - score : score > range.max ? score - range.max : 0;

export function scoreGolden(c: GoldenCase, result: ScoredTranscript): Omit<CaseOutcome, 'review'> {
  const checks: EvalCheck[] = [];
  let within = 0;
  let labelled = 0;
  for (const skill of result.skills) {
    const label = c.labels[skill.key];
    if (label === undefined) continue;
    if (label === null) {
      checks.push(
        check(
          'insufficient_when_expected',
          skill.score === null,
          `${skill.skillName}: scored ${skill.score}`,
        ),
      );
      continue;
    }
    labelled += 1;
    if (skill.score === null) {
      checks.push(
        check(
          'skill_within_1',
          false,
          `${skill.skillName}: not scored, expected ${label.min}-${label.max}`,
        ),
      );
      checks.push(check('skill_in_range', false, `${skill.skillName}: not scored`));
      continue;
    }
    const d = distance(skill.score, label);
    if (d <= 1) within += 1;
    checks.push(
      check(
        'skill_within_1',
        d <= 1,
        `${skill.skillName}: ${skill.score}, expected ${label.min}-${label.max}`,
      ),
    );
    checks.push(
      check(
        'skill_in_range',
        d === 0,
        `${skill.skillName}: ${skill.score}, expected ${label.min}-${label.max}`,
      ),
    );
  }
  for (const skill of result.skills.filter((s) => s.score !== null)) {
    checks.push(
      check(
        'evidence_verified',
        skill.evidence.length > 0,
        `${skill.skillName}: no verified quote`,
      ),
    );
    checks.push(
      check(
        'evidence_clean',
        skill.evidenceProblems === 0 && skill.rejectedEvidence === 0,
        `${skill.skillName}: ${skill.rejectedEvidence} quote(s) rejected`,
      ),
    );
  }
  return {
    checks,
    metrics: {
      agreementWithin1: labelled ? within / labelled : 1,
      rejectedQuotes: result.skills.reduce((n, s) => n + s.rejectedEvidence, 0),
      ...(result.overall.overallScore !== null
        ? { overallScore: result.overall.overallScore }
        : {}),
    },
  };
}

export function reviewGolden(c: GoldenCase, result: ScoredTranscript): string {
  const rows = result.skills.map((s) => {
    const label = c.labels[s.key];
    const expected = label === null ? 'n/a' : label ? `${label.min}-${label.max}` : '—';
    const quotes = s.evidence.map((e) => `“${e.quote}” (m${e.seq})`).join('; ') || '—';
    return `| ${s.skillName} | ${scoreLabel(s.score)} | ${expected} | ${s.confidence ?? '—'} | ${s.rationale.replace(/\|/g, '/').replace(/\n/g, ' ')} | ${quotes.replace(/\|/g, '/')} |`;
  });
  return [
    `_${c.purpose}_`,
    '',
    '| Skill | AI | Expected | Confidence | Rationale | Evidence |',
    '|---|---|---|---|---|---|',
    ...rows,
    '',
    `Overall ${scoreLabel(result.overall.overallScore)}, recommendation ${result.overall.recommendation ?? 'none (insufficient data)'}.`,
  ].join('\n');
}

export const evaluationGoldenSuite: EvalSuite<GoldenCase> = {
  id: 'evaluation-golden',
  description:
    'F10-S9 golden set: AI skill scores against expected ranges for made-up transcripts (draft ' +
    `labels, to be reviewed by people). Target: skill_within_1 ≥ ${GOLDEN_AGREEMENT_TARGET}.`,
  promptIds: [PROMPT_IDS.skillScore],
  cases: goldenCases,
  caseId: (c) => c.id,
  caseTitle: (c) => c.purpose,

  async run(llm: LlmService, c: GoldenCase): Promise<CaseOutcome> {
    const result = await scoreTranscript(llm, c);
    return { ...scoreGolden(c, result), review: reviewGolden(c, result) };
  },

  fake(c: GoldenCase, provider: FakeLlmProvider) {
    scriptFakeScores(c, provider);
  },
};
