// F10-S5 — score aggregation. The overall score and the recommendation are computed here, in
// code, never by the model: the same skill scores always give the same result. Pure.

import type { Recommendation } from '@aiinterviewer/shared';

export interface SkillForAggregation {
  /** 1 … 5, from the job skill (F05). */
  weight: number;
  mustHave: boolean;
  /** 1 … 5, or null when there was not enough evidence (never counted as a 1). */
  score: number | null;
}

export interface Aggregate {
  /** Weighted mean of the scored skills, 1.00 … 5.00 (2 decimals); null when nothing was scored. */
  overallScore: number | null;
  /** Share of the total skill weight that could be scored (0 … 1). */
  coveredWeightRatio: number;
  /** Too little could be scored for an overall result: no recommendation is given. */
  insufficientData: boolean;
  recommendation: Recommendation | null;
}

/** At least this share of the skill weight must be scored for an overall recommendation. */
export const MIN_COVERED_WEIGHT_RATIO = 0.5;

/**
 * Lower bounds (overall score × 100) of each recommendation band, best first. Compared on whole
 * numbers so a boundary value can never fall either way through floating-point rounding.
 */
export const RECOMMENDATION_BANDS: readonly { min: number; recommendation: Recommendation }[] = [
  { min: 425, recommendation: 'STRONG_YES' },
  { min: 350, recommendation: 'YES' },
  { min: 250, recommendation: 'MAYBE' },
  { min: 0, recommendation: 'NO' },
];

const ORDER: Recommendation[] = ['NO', 'MAYBE', 'YES', 'STRONG_YES'];
const atMost = (r: Recommendation, cap: Recommendation) =>
  ORDER.indexOf(r) <= ORDER.indexOf(cap) ? r : cap;

const weightOf = (s: SkillForAggregation) => Math.max(1, Math.round(s.weight));

function assertScore(score: number | null): void {
  if (score !== null && !(Number.isInteger(score) && score >= 1 && score <= 5)) {
    throw new Error(`aggregate: invalid skill score ${score}`);
  }
}

/**
 * Must-have rules: a must-have scored 1 caps the recommendation at NO; one scored 2, or not
 * scored at all, caps it at MAYBE (a critical skill cannot be strong when it is weak or unknown).
 */
function mustHaveCap(skills: readonly SkillForAggregation[]): Recommendation {
  let cap: Recommendation = 'STRONG_YES';
  for (const s of skills) {
    if (!s.mustHave) continue;
    if (s.score === 1) return 'NO';
    if (s.score === null || s.score === 2) cap = 'MAYBE';
  }
  return cap;
}

export function aggregateScores(skills: readonly SkillForAggregation[]): Aggregate {
  skills.forEach((s) => assertScore(s.score));
  const total = skills.reduce((sum, s) => sum + weightOf(s), 0);
  const scored = skills.filter((s) => s.score !== null);
  const covered = scored.reduce((sum, s) => sum + weightOf(s), 0);
  const weighted = scored.reduce((sum, s) => sum + weightOf(s) * s.score!, 0);

  const coveredWeightRatio = total === 0 ? 0 : covered / total;
  if (covered === 0) {
    return { overallScore: null, coveredWeightRatio, insufficientData: true, recommendation: null };
  }
  const overallScore = Math.round((weighted * 100) / covered) / 100;
  // covered/total < MIN, on whole numbers.
  const insufficientData = covered * 100 < MIN_COVERED_WEIGHT_RATIO * 100 * total;
  if (insufficientData) {
    return { overallScore, coveredWeightRatio, insufficientData, recommendation: null };
  }
  const band = RECOMMENDATION_BANDS.find((b) => weighted * 100 >= b.min * covered)!;
  return {
    overallScore,
    coveredWeightRatio,
    insufficientData,
    recommendation: atMost(band.recommendation, mustHaveCap(skills)),
  };
}
