import { describe, expect, it } from 'vitest';

import {
  aggregateScores,
  MIN_COVERED_WEIGHT_RATIO,
  RECOMMENDATION_BANDS,
  type SkillForAggregation,
} from '../evaluation.aggregate';

// F10-S5 — aggregation (near-exhaustive, per CLAUDE.md): weighted mean in code, insufficient
// data, recommendation bands and must-have caps.

const skill = (score: number | null, weight = 3, mustHave = false): SkillForAggregation => ({
  score,
  weight,
  mustHave,
});

describe('overall score', () => {
  it('is the weighted mean of the scored skills, to 2 decimals', () => {
    // (5*4 + 3*2 + 1*5) / 9 = 31/9 = 3.444…
    expect(aggregateScores([skill(4, 5), skill(2, 3), skill(5, 1)]).overallScore).toBe(3.44);
  });

  it('equals the score when every skill has the same score', () => {
    for (const s of [1, 2, 3, 4, 5]) {
      expect(aggregateScores([skill(s, 1), skill(s, 5), skill(s, 3)]).overallScore).toBe(s);
    }
  });

  it('rounds half up', () => {
    // (4*1 + 5*1 + 4*1 + 5*1 + 4*1 + 5*1 + 4*1 + 5*1)/8 = 4.5; (3+4)/2 = 3.5; 3.125 → 3.13
    expect(aggregateScores([skill(3, 1), skill(4, 1)]).overallScore).toBe(3.5);
    expect(aggregateScores([skill(3, 5), skill(3, 2), skill(4, 1)]).overallScore).toBe(3.13);
  });

  it('leaves insufficient-data skills out instead of counting them as 1', () => {
    const result = aggregateScores([skill(4, 3), skill(null, 2)]);
    expect(result.overallScore).toBe(4);
    expect(result.coveredWeightRatio).toBeCloseTo(0.6);
  });

  it('is deterministic: same input, same output, whatever the order', () => {
    const skills = [skill(4, 5, true), skill(2, 3), skill(null, 1), skill(5, 2)];
    const a = aggregateScores(skills);
    const b = aggregateScores([...skills].reverse());
    expect(a).toEqual(b);
    expect(aggregateScores(skills)).toEqual(a);
  });

  it('rejects scores outside 1 … 5 or not whole', () => {
    for (const bad of [0, 6, 2.5, Number.NaN]) {
      expect(() => aggregateScores([skill(bad)])).toThrow(/invalid skill score/);
    }
  });

  it('treats a weight below 1 as 1 and rounds fractional weights', () => {
    expect(aggregateScores([skill(5, 0), skill(1, 1)]).overallScore).toBe(3);
    expect(aggregateScores([skill(5, 2.6), skill(2, 1)]).overallScore).toBe(4.25);
  });
});

describe('insufficient data', () => {
  it('no skills, or none scored: no score, no recommendation', () => {
    for (const skills of [[], [skill(null), skill(null, 5, true)]]) {
      expect(aggregateScores(skills)).toEqual({
        overallScore: null,
        coveredWeightRatio: 0,
        insufficientData: true,
        recommendation: null,
      });
    }
  });

  it(`below ${MIN_COVERED_WEIGHT_RATIO * 100}% of the weight scored: score shown, no recommendation`, () => {
    const result = aggregateScores([skill(5, 2), skill(null, 3)]);
    expect(result).toMatchObject({ overallScore: 5, insufficientData: true, recommendation: null });
  });

  it('exactly half the weight scored is enough', () => {
    const result = aggregateScores([skill(4, 2), skill(null, 2)]);
    expect(result.insufficientData).toBe(false);
    expect(result.recommendation).toBe('YES');
  });
});

describe('recommendation bands', () => {
  const single = (weighted: number, covered: number) => {
    // Builds skills whose weighted mean is weighted/covered exactly.
    const skills: SkillForAggregation[] = [];
    let left = weighted;
    for (let i = 0; i < covered; i += 1) {
      const remaining = covered - i - 1;
      const s = Math.min(5, Math.max(1, left - remaining));
      skills.push(skill(s, 1));
      left -= s;
    }
    return aggregateScores(skills);
  };

  it.each([
    [5, 'STRONG_YES'],
    [4, 'YES'],
    [3, 'MAYBE'],
    [2, 'NO'],
    [1, 'NO'],
  ] as const)('a flat %i gives %s', (score, expected) => {
    expect(aggregateScores([skill(score, 3)]).recommendation).toBe(expected);
  });

  it('band edges are inclusive and exact (no floating-point drift)', () => {
    expect(single(17, 4).recommendation).toBe('STRONG_YES'); // 4.25
    expect(single(42, 10).recommendation).toBe('YES'); // 4.20
    expect(single(7, 2).recommendation).toBe('YES'); // 3.50
    expect(single(34, 10).recommendation).toBe('MAYBE'); // 3.40
    expect(single(5, 2).recommendation).toBe('MAYBE'); // 2.50
    expect(single(24, 10).recommendation).toBe('NO'); // 2.40
  });

  it('a mean just under a band edge that displays as the edge still falls below it', () => {
    // 225 / 53 = 4.2453… → shown as 4.25, but below the STRONG_YES edge.
    const skills = [
      skill(5, 5),
      skill(5, 5),
      ...Array.from({ length: 8 }, () => skill(4, 5)),
      skill(5, 3),
    ];
    const result = aggregateScores(skills);
    expect(result.overallScore).toBe(4.25);
    expect(result.recommendation).toBe('YES');
  });

  it('bands are ordered best first and end at 0', () => {
    const mins = RECOMMENDATION_BANDS.map((b) => b.min);
    expect([...mins].sort((a, b) => b - a)).toEqual(mins);
    expect(mins.at(-1)).toBe(0);
  });
});

describe('must-have caps', () => {
  it('a must-have scored 1 caps the recommendation at NO', () => {
    const result = aggregateScores([skill(5, 5), skill(5, 5), skill(1, 1, true)]);
    expect(result.overallScore).toBeGreaterThan(4.25);
    expect(result.recommendation).toBe('NO');
  });

  it('a must-have scored 2 caps it at MAYBE', () => {
    expect(aggregateScores([skill(5, 5), skill(2, 1, true)]).recommendation).toBe('MAYBE');
  });

  it('a must-have without enough evidence caps it at MAYBE', () => {
    expect(aggregateScores([skill(5, 5), skill(null, 1, true)]).recommendation).toBe('MAYBE');
  });

  it('caps never raise a recommendation', () => {
    expect(aggregateScores([skill(1, 5), skill(2, 1, true)]).recommendation).toBe('NO');
  });

  it('must-haves scored 3 or more do not cap', () => {
    expect(aggregateScores([skill(5, 5), skill(3, 1, true)]).recommendation).toBe('STRONG_YES');
  });

  it('non-must-have weak skills do not cap', () => {
    expect(aggregateScores([skill(5, 5), skill(5, 5), skill(1, 1)]).recommendation).toBe(
      'STRONG_YES',
    );
  });
});
