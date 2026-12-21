import { APPLICATION_STATUSES, type ActivityItem } from '@aiinterviewer/shared';
import { describe, expect, it } from 'vitest';

import { allowedDecisions } from '../decisions';
import { HEATMAP_LEGEND, scoreCellStyle } from '../heatmap';
import { activityVerb, formatScore, messageAnchor } from '../labels';

describe('scoreCellStyle', () => {
  it('maps each score to its own ramp step, light and dark', () => {
    const classes = [1, 2, 3, 4, 5].map((s) => scoreCellStyle(s).className);
    expect(new Set(classes).size).toBe(5);
    for (const c of classes) expect(c).toMatch(/bg-\[#[0-9a-f]{6}\].*dark:bg-\[#[0-9a-f]{6}\]/);
    expect(scoreCellStyle(4).label).toBe('4');
  });

  it('shows insufficient data as a neutral "n/a", never as a ramp colour', () => {
    expect(scoreCellStyle(null)).toEqual({
      className: 'bg-muted text-muted-foreground',
      label: 'n/a',
    });
    expect(scoreCellStyle(undefined).label).toBe('n/a');
  });

  it('clamps and rounds out-of-range values', () => {
    expect(scoreCellStyle(0).className).toBe(scoreCellStyle(1).className);
    expect(scoreCellStyle(7).className).toBe(scoreCellStyle(5).className);
    expect(scoreCellStyle(3.6).className).toBe(scoreCellStyle(4).className);
  });

  it('has a legend entry per score, lowest first', () => {
    expect(HEATMAP_LEGEND.map((l) => l.score)).toEqual([1, 2, 3, 4, 5]);
  });
});

describe('allowedDecisions', () => {
  it('only after the interview, following the pipeline rules', () => {
    const table = Object.fromEntries(APPLICATION_STATUSES.map((s) => [s, allowedDecisions(s)]));
    expect(table).toEqual({
      NEW: [],
      INVITED: [],
      IN_PROGRESS: [],
      COMPLETED: ['ADVANCE', 'REJECT', 'HOLD'],
      EVALUATED: ['ADVANCE', 'REJECT', 'HOLD'],
      REJECTED: [],
      ADVANCED: ['REJECT'],
      EXPIRED: [],
    });
  });
});

const item = (over: Partial<ActivityItem>): ActivityItem => ({
  type: 'INTERVIEW_COMPLETED',
  at: '2026-12-01T09:00:00.000Z',
  applicationId: '00000000-0000-4000-8000-000000000001',
  candidateName: 'Jane Doe',
  jobId: '00000000-0000-4000-8000-000000000002',
  jobTitle: 'Engineer',
  decision: null,
  recommendation: null,
  actorName: null,
  ...over,
});

describe('labels', () => {
  it('formats scores with two decimals', () => {
    expect(formatScore(4.5)).toBe('4.50');
    expect(formatScore(3.625)).toBe('3.63');
    expect(formatScore(null)).toBe('—');
  });

  it('describes each activity', () => {
    expect(activityVerb(item({}))).toBe('finished the interview');
    expect(activityVerb(item({ type: 'INTERVIEW_ABANDONED' }))).toBe(
      'left the interview unfinished',
    );
    expect(activityVerb(item({ type: 'EVALUATION_COMPLETED', recommendation: 'STRONG_YES' }))).toBe(
      'was evaluated: strong yes',
    );
    expect(activityVerb(item({ type: 'EVALUATION_COMPLETED' }))).toBe(
      'was evaluated: insufficient data',
    );
    expect(
      activityVerb(item({ type: 'DECISION_RECORDED', decision: 'ADVANCE', actorName: 'Riley' })),
    ).toBe('was advanced by Riley');
  });

  it('builds transcript anchors', () => {
    expect(messageAnchor(12)).toBe('message-12');
  });
});
