import {
  RECOMMENDATIONS,
  SCORE_BUCKETS,
  type Recommendation,
  type ScoreBucket,
  type ScoreDistributionPeriod,
} from '@aiinterviewer/shared';

// F12-S12 — score distributions for bias monitoring. Pure functions over scores and outcomes; no
// candidate attributes (protected or otherwise) are collected or used. A sudden shift in a job's
// distribution, a high override rate or frequent disagreement with the AI are prompts for a human
// to look closer, not findings in themselves.

/** Months with fewer evaluations than this are flagged as too small to read anything into. */
export const MIN_SAMPLE = 10;

export interface DistributionInput {
  applicationId: string;
  completedAt: Date | null;
  overallScore: number | null;
  aiOverallScore: number | null;
  recommendation: Recommendation | null;
  insufficientData: boolean;
  skillScores: { skillName: string; score: number | null; aiScore: number | null }[];
  latestDecision: 'ADVANCE' | 'REJECT' | 'HOLD' | null;
}

export function monthKey(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** The last `months` month keys up to and including `now`'s month, oldest first. */
export function monthRange(now: Date, months: number): string[] {
  const keys: string[] = [];
  for (let i = months - 1; i >= 0; i -= 1) {
    keys.push(monthKey(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))));
  }
  return keys;
}

export function bucketOf(score: number): ScoreBucket {
  if (score < 2) return '1-2';
  if (score < 3) return '2-3';
  if (score < 4) return '3-4';
  return '4-5';
}

/** ADVANCE against a NO, or REJECT against a YES / STRONG_YES. MAYBE and HOLD never disagree. */
export function disagrees(
  recommendation: Recommendation | null,
  decision: DistributionInput['latestDecision'],
): boolean | null {
  if (!recommendation || !decision || decision === 'HOLD') return null;
  if (recommendation === 'MAYBE') return false;
  const positive = recommendation === 'YES' || recommendation === 'STRONG_YES';
  return positive ? decision === 'REJECT' : decision === 'ADVANCE';
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const mean = (values: number[]) =>
  values.length === 0 ? null : round2(values.reduce((a, b) => a + b, 0) / values.length);

/** Keeps the latest evaluation of each application (re-runs replace earlier ones). */
export function currentOnly(rows: DistributionInput[]): DistributionInput[] {
  const latest = new Map<string, DistributionInput>();
  for (const row of rows) {
    const prev = latest.get(row.applicationId);
    if (!prev || (row.completedAt?.getTime() ?? 0) >= (prev.completedAt?.getTime() ?? 0)) {
      latest.set(row.applicationId, row);
    }
  }
  return [...latest.values()];
}

export function summariseMonths(
  rows: DistributionInput[],
  months: string[],
): ScoreDistributionPeriod[] {
  return months.map((month) => {
    const inMonth = rows.filter((r) => r.completedAt && monthKey(r.completedAt) === month);
    const scored = inMonth.filter((r) => r.overallScore !== null && !r.insufficientData);
    const buckets = Object.fromEntries(SCORE_BUCKETS.map((b) => [b, 0])) as Record<
      ScoreBucket,
      number
    >;
    for (const r of scored) buckets[bucketOf(r.overallScore!)] += 1;
    const recommendations = Object.fromEntries(RECOMMENDATIONS.map((k) => [k, 0])) as Record<
      Recommendation,
      number
    >;
    for (const r of inMonth) if (r.recommendation) recommendations[r.recommendation] += 1;
    const overridden = inMonth.filter((r) =>
      r.skillScores.some((s) => s.score !== s.aiScore),
    ).length;
    const verdicts = inMonth
      .map((r) => disagrees(r.recommendation, r.latestDecision))
      .filter((v): v is boolean => v !== null);
    return {
      month,
      evaluated: inMonth.length,
      insufficientData: inMonth.length - scored.length,
      meanOverall: mean(scored.map((r) => r.overallScore!)),
      meanAiOverall: mean(
        inMonth.map((r) => r.aiOverallScore).filter((v): v is number => v !== null),
      ),
      buckets,
      recommendations,
      overrideRate: inMonth.length === 0 ? 0 : round2(overridden / inMonth.length),
      disagreementRate:
        verdicts.length === 0 ? null : round2(verdicts.filter(Boolean).length / verdicts.length),
    };
  });
}

export function summariseSkills(rows: DistributionInput[]) {
  const bySkill = new Map<string, { scores: number[]; insufficient: number }>();
  for (const row of rows) {
    for (const s of row.skillScores) {
      const entry = bySkill.get(s.skillName) ?? { scores: [], insufficient: 0 };
      if (s.score === null) entry.insufficient += 1;
      else entry.scores.push(s.score);
      bySkill.set(s.skillName, entry);
    }
  }
  return [...bySkill.entries()]
    .map(([name, e]) => ({
      name,
      scored: e.scores.length,
      meanScore: mean(e.scores),
      insufficientData: e.insufficient,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
