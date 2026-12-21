import {
  SCORE_BUCKETS,
  type ScoreBucket,
  type ScoreDistributionPeriod,
} from '@aiinterviewer/shared';

import { scoreCellStyle } from '@/lib/reports/heatmap';

// Overall-score bands for the bias report (F12-S12). Same validated ordinal blue ramp as the
// results heat map (light and dark steps), skipping the middle step so the four bands sit further
// apart. A legend names every band and each segment's title repeats its count and share.

const BAND_STEP: Record<ScoreBucket, number> = { '1-2': 1, '2-3': 2, '3-4': 4, '4-5': 5 };

export const SCORE_BAND_LABELS: Record<ScoreBucket, string> = {
  '1-2': '1 – 2',
  '2-3': '2 – 3',
  '3-4': '3 – 4',
  '4-5': '4 – 5',
};

export function bandClassName(bucket: ScoreBucket): string {
  return scoreCellStyle(BAND_STEP[bucket]).className;
}

export interface BandSegment {
  bucket: ScoreBucket;
  count: number;
  /** 0-100, rounded. */
  share: number;
}

/** Non-empty bands of a month, lowest first, with their share of scored candidates. */
export function bandSegments(period: Pick<ScoreDistributionPeriod, 'buckets'>): BandSegment[] {
  const total = SCORE_BUCKETS.reduce((n, b) => n + period.buckets[b], 0);
  if (total === 0) return [];
  return SCORE_BUCKETS.filter((b) => period.buckets[b] > 0).map((bucket) => ({
    bucket,
    count: period.buckets[bucket],
    share: Math.round((period.buckets[bucket] / total) * 100),
  }));
}

const monthFormat = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

/** `2026-12` → "Dec 2026". */
export function monthLabel(month: string): string {
  return monthFormat.format(new Date(`${month}-01T00:00:00Z`));
}
