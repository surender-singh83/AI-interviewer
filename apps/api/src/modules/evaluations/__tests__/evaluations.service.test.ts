import { describe, expect, it } from 'vitest';

import {
  LlmBudgetExceededError,
  LlmRefusedError,
  LlmUnavailableError,
  LlmUnusableAnswerError,
} from '../../llm/llm.errors';
import type { SkillScoreOutput } from '../../llm/prompts/skill-score/v1';
import { segmentTranscript } from '../evaluation.segments';
import {
  EVIDENCE_NOT_VERIFIED,
  evaluationErrorCode,
  languageIsAssessed,
  NOT_ENOUGH_EVIDENCE,
  shownCandidateMessages,
  toSkillScoreData,
} from '../evaluations.service';

import { MESSAGES, RUBRIC, SECTIONS } from './fixtures';

// F10-S4/S7 — pure parts of the evaluation service.

const [pg] = segmentTranscript({ rubric: RUBRIC, sections: SECTIONS, messages: MESSAGES });
const shown = shownCandidateMessages(pg!);
const output: SkillScoreOutput = {
  insufficientEvidence: false,
  score: 4,
  confidence: 'HIGH',
  rationale: 'Concrete and measured.',
  evidence: [
    { messageRef: 'm2', quote: 'found a sequential scan' },
    { messageRef: 'm4', quote: 'I personally rebuilt the cluster overnight' },
  ],
};

describe('toSkillScoreData', () => {
  it('keeps verified quotes and counts the rejected ones', () => {
    const data = toSkillScoreData(RUBRIC[0]!, output, shown);
    expect(data).toMatchObject({
      rubricCriterionId: RUBRIC[0]!.id,
      skillName: 'PostgreSQL',
      weight: 5,
      mustHave: true,
      score: 4,
      confidence: 'HIGH',
      rejectedEvidence: 1,
    });
    expect(data.evidence.map((e) => e.seq)).toEqual([2]);
  });

  it('a score whose quotes are all fabricated is not kept (insufficient data)', () => {
    const data = toSkillScoreData(
      RUBRIC[0]!,
      { ...output, evidence: [{ messageRef: 'm2', quote: 'something never written here' }] },
      shown,
    );
    expect(data).toMatchObject({
      score: null,
      confidence: 'LOW',
      evidence: [],
      rejectedEvidence: 1,
    });
    expect(data.rationale.startsWith(EVIDENCE_NOT_VERIFIED)).toBe(true);
  });

  it('an uncovered skill is insufficient data without a model call', () => {
    expect(toSkillScoreData(RUBRIC[1]!, null, [])).toMatchObject({
      score: null,
      confidence: null,
      rationale: NOT_ENOUGH_EVIDENCE,
      evidence: [],
    });
  });

  it('keeps the model saying there is not enough evidence', () => {
    const data = toSkillScoreData(
      RUBRIC[0]!,
      { ...output, insufficientEvidence: true, score: null, evidence: [] },
      shown,
    );
    expect(data).toMatchObject({ score: null, evidence: [], rejectedEvidence: 0 });
  });
});

describe('evaluationErrorCode', () => {
  it('maps AI failures to provider-neutral codes', () => {
    expect(evaluationErrorCode(new LlmBudgetExceededError({ used: 1, limit: 1 }))).toBe(
      'AI_BUDGET_EXCEEDED',
    );
    expect(evaluationErrorCode(new LlmRefusedError())).toBe('AI_REFUSED');
    expect(evaluationErrorCode(new LlmUnusableAnswerError())).toBe('AI_UNUSABLE_ANSWER');
    expect(evaluationErrorCode(new LlmUnavailableError())).toBe('AI_UNAVAILABLE');
    expect(evaluationErrorCode(new Error('boom'))).toBe('INTERNAL');
  });
});

describe('languageIsAssessed', () => {
  it.each([
    ['Written communication', true],
    ['Business English', true],
    ['Technical writing', true],
    ['PostgreSQL', false],
    ['Communication', false],
    ['Stakeholder management', false],
  ])('%s → %s', (name, expected) => {
    expect(languageIsAssessed(name)).toBe(expected);
  });
});
