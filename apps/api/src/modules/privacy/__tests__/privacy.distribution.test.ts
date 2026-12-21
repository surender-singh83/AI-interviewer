import { describe, expect, it } from 'vitest';

import {
  bucketOf,
  currentOnly,
  disagrees,
  monthRange,
  summariseMonths,
  summariseSkills,
  type DistributionInput,
} from '../privacy.distribution';

// F12-S12 — score distribution maths.

const row = (over: Partial<DistributionInput>): DistributionInput => ({
  applicationId: 'a1',
  completedAt: new Date('2026-12-05T10:00:00Z'),
  overallScore: 3.5,
  aiOverallScore: 3.5,
  recommendation: 'YES',
  insufficientData: false,
  skillScores: [{ skillName: 'SQL', score: 4, aiScore: 4 }],
  latestDecision: null,
  ...over,
});

describe('score distribution', () => {
  it('lists the months oldest first, across a year boundary', () => {
    expect(monthRange(new Date('2027-02-10T00:00:00Z'), 4)).toEqual([
      '2026-11',
      '2026-12',
      '2027-01',
      '2027-02',
    ]);
  });

  it('buckets scores with the upper edge inclusive', () => {
    expect([1, 1.99, 2, 3.5, 4, 5].map(bucketOf)).toEqual([
      '1-2',
      '1-2',
      '2-3',
      '3-4',
      '4-5',
      '4-5',
    ]);
  });

  it('only counts disagreement on clear outcomes', () => {
    expect(disagrees('YES', 'REJECT')).toBe(true);
    expect(disagrees('STRONG_YES', 'ADVANCE')).toBe(false);
    expect(disagrees('NO', 'ADVANCE')).toBe(true);
    expect(disagrees('NO', 'REJECT')).toBe(false);
    expect(disagrees('MAYBE', 'REJECT')).toBe(false);
    expect(disagrees('YES', 'HOLD')).toBeNull();
    expect(disagrees(null, 'ADVANCE')).toBeNull();
    expect(disagrees('YES', null)).toBeNull();
  });

  it('keeps only the latest evaluation per application', () => {
    const rows = currentOnly([
      row({ applicationId: 'a1', completedAt: new Date('2026-12-01'), overallScore: 2 }),
      row({ applicationId: 'a1', completedAt: new Date('2026-12-03'), overallScore: 4 }),
      row({ applicationId: 'a2' }),
    ]);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.applicationId === 'a1')!.overallScore).toBe(4);
  });

  it('summarises a month: means, buckets, recommendations, override and disagreement rates', () => {
    const [nov, dec] = summariseMonths(
      [
        row({
          applicationId: 'a1',
          overallScore: 4.5,
          aiOverallScore: 4,
          recommendation: 'STRONG_YES',
          latestDecision: 'ADVANCE',
          skillScores: [{ skillName: 'SQL', score: 5, aiScore: 4 }],
        }),
        row({
          applicationId: 'a2',
          overallScore: 2.5,
          aiOverallScore: 2.5,
          recommendation: 'NO',
          latestDecision: 'ADVANCE',
        }),
        row({
          applicationId: 'a3',
          overallScore: null,
          aiOverallScore: null,
          insufficientData: true,
          recommendation: null,
        }),
      ],
      ['2026-11', '2026-12'],
    );
    expect(nov).toMatchObject({
      evaluated: 0,
      meanOverall: null,
      overrideRate: 0,
      disagreementRate: null,
    });
    expect(dec).toMatchObject({
      evaluated: 3,
      insufficientData: 1,
      meanOverall: 3.5,
      meanAiOverall: 3.25,
      buckets: { '1-2': 0, '2-3': 1, '3-4': 0, '4-5': 1 },
      recommendations: { STRONG_YES: 1, YES: 0, MAYBE: 0, NO: 1 },
      overrideRate: 0.33,
      disagreementRate: 0.5,
    });
  });

  it('summarises skills by name, counting insufficient data separately', () => {
    expect(
      summariseSkills([
        row({
          skillScores: [
            { skillName: 'SQL', score: 4, aiScore: 4 },
            { skillName: 'APIs', score: null, aiScore: null },
          ],
        }),
        row({ skillScores: [{ skillName: 'SQL', score: 3, aiScore: 3 }] }),
      ]),
    ).toEqual([
      { name: 'APIs', scored: 0, meanScore: null, insufficientData: 1 },
      { name: 'SQL', scored: 2, meanScore: 3.5, insufficientData: 0 },
    ]);
  });
});
