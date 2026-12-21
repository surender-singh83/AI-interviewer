import type { JobResultRow } from '@aiinterviewer/shared';
import { describe, expect, it } from 'vitest';

import { pdfSafe } from '../reports.pdf';
import {
  countEvents,
  jobsNeedingAttention,
  mergeActivity,
  sortResultRows,
} from '../reports.service';

// F11 pure helpers: result sorting, activity merge, jobs needing attention, event counts, PDF text.

let n = 0;
function row(
  first: string,
  last: string,
  overall: number | null,
  skill: number | null,
  endedAt: string | null = null,
): JobResultRow {
  n += 1;
  return {
    applicationId: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    candidate: { id: `c${n}`, firstName: first, lastName: last },
    status: 'EVALUATED',
    interviewStatus: 'COMPLETED',
    interviewEndedAt: endedAt,
    evaluation:
      overall === null && skill === null
        ? null
        : {
            id: `e${n}`,
            status: 'COMPLETED',
            overallScore: overall,
            aiOverallScore: overall,
            recommendation: null,
            insufficientData: overall === null,
            overridden: false,
          },
    scores:
      skill === undefined
        ? []
        : [
            {
              skillId: 'skill-a',
              skillScoreId: `s${n}`,
              score: skill,
              aiScore: skill,
              insufficientData: skill === null,
              overridden: false,
            },
          ],
    latestDecision: null,
  };
}

const first = (rows: JobResultRow[]) => rows.map((r) => r.candidate.firstName);

describe('sortResultRows', () => {
  const rows = [
    row('Ann', 'Zed', 3.2, 2, '2026-12-01T10:00:00.000Z'),
    row('Bob', 'Young', null, null, '2026-12-01T12:00:00.000Z'),
    row('Cid', 'Xu', 4.8, 5, '2026-12-01T09:00:00.000Z'),
    row('Dee', 'Wu', 3.2, null, null),
  ];

  it('overall desc; ties by last name; missing last', () => {
    expect(first(sortResultRows(rows, { sort: 'overall', order: 'desc' }))).toEqual([
      'Cid',
      'Dee',
      'Ann',
      'Bob',
    ]);
  });

  it('overall asc keeps missing values last', () => {
    expect(first(sortResultRows(rows, { sort: 'overall', order: 'asc' }))).toEqual([
      'Dee',
      'Ann',
      'Cid',
      'Bob',
    ]);
  });

  it('by skill score, both orders, missing last', () => {
    expect(
      first(sortResultRows(rows, { sort: 'skill', order: 'desc', skillId: 'skill-a' })),
    ).toEqual(['Cid', 'Ann', 'Dee', 'Bob']);
    expect(
      first(sortResultRows(rows, { sort: 'skill', order: 'asc', skillId: 'skill-a' })),
    ).toEqual(['Ann', 'Cid', 'Dee', 'Bob']);
  });

  it('a skill the row has no cell for counts as missing', () => {
    expect(first(sortResultRows(rows, { sort: 'skill', order: 'desc', skillId: 'other' }))).toEqual(
      ['Dee', 'Cid', 'Bob', 'Ann'],
    );
  });

  it('by name (last, first) and by completion time', () => {
    expect(first(sortResultRows(rows, { sort: 'name', order: 'asc' }))).toEqual([
      'Dee',
      'Cid',
      'Bob',
      'Ann',
    ]);
    expect(first(sortResultRows(rows, { sort: 'completed', order: 'desc' }))).toEqual([
      'Bob',
      'Ann',
      'Cid',
      'Dee',
    ]);
  });

  it('does not mutate its input', () => {
    const copy = [...rows];
    sortResultRows(rows, { sort: 'name', order: 'desc' });
    expect(rows).toEqual(copy);
  });
});

const app = (name: string) => ({
  id: `00000000-0000-4000-8000-00000000000${name.length}`,
  candidate: { firstName: name, lastName: 'Doe' },
  job: { id: '00000000-0000-4000-8000-0000000000aa', title: 'Engineer' },
});

describe('mergeActivity', () => {
  it('merges the sources newest first and caps the list', () => {
    const at = (m: number) => new Date(Date.UTC(2026, 11, 1, 9, m));
    const items = mergeActivity(
      {
        sessions: [
          { status: 'COMPLETED', endedAt: at(10), application: app('Ann') },
          { status: 'ABANDONED', endedAt: at(1), application: app('Bo') },
        ],
        evaluations: [{ completedAt: at(11), recommendation: 'YES', application: app('Ann') }],
        decisions: [
          {
            createdAt: at(20),
            decision: 'ADVANCE',
            decidedBy: { name: 'Riley Recruiter' },
            application: app('Ann'),
          },
        ],
      },
      3,
    );
    expect(items.map((i) => i.type)).toEqual([
      'DECISION_RECORDED',
      'EVALUATION_COMPLETED',
      'INTERVIEW_COMPLETED',
    ]);
    expect(items[0]).toMatchObject({
      candidateName: 'Ann Doe',
      jobTitle: 'Engineer',
      decision: 'ADVANCE',
      actorName: 'Riley Recruiter',
    });
    expect(items[1]!.recommendation).toBe('YES');
  });

  it('labels abandoned interviews', () => {
    const items = mergeActivity({
      sessions: [{ status: 'ABANDONED', endedAt: new Date(), application: app('Bo') }],
      evaluations: [],
      decisions: [],
    });
    expect(items[0]!.type).toBe('INTERVIEW_ABANDONED');
  });
});

describe('jobsNeedingAttention', () => {
  const job = (id: string, title: string, approved: boolean) => ({
    id,
    title,
    templates: approved ? [{ id: 't' }] : [],
  });

  it('keeps jobs awaiting review or without an approved template, most awaiting first', () => {
    const result = jobsNeedingAttention({
      jobs: [
        job('a', 'Alpha', true),
        job('b', 'Beta', true),
        job('c', 'Gamma', false),
        job('d', 'Delta', true),
      ],
      byJobStatus: [
        { jobId: 'a', status: 'EVALUATED', _count: { _all: 2 } },
        { jobId: 'a', status: 'IN_PROGRESS', _count: { _all: 1 } },
        { jobId: 'b', status: 'EVALUATED', _count: { _all: 5 } },
        { jobId: 'd', status: 'NEW', _count: { _all: 4 } },
      ],
      awaiting: [
        { jobId: 'a', _count: { _all: 2 } },
        { jobId: 'b', _count: { _all: 5 } },
      ],
    } as never);
    expect(result.map((j) => j.title)).toEqual(['Beta', 'Alpha', 'Gamma']);
    expect(result[1]).toEqual({
      jobId: 'a',
      title: 'Alpha',
      awaitingReview: 2,
      inProgress: 1,
      totalCandidates: 3,
      templateApproved: true,
    });
  });

  it('caps the list', () => {
    const jobs = Array.from({ length: 8 }, (_, i) => job(`j${i}`, `Job ${i}`, false));
    expect(jobsNeedingAttention({ jobs, byJobStatus: [], awaiting: [] } as never)).toHaveLength(5);
  });
});

describe('countEvents', () => {
  it('counts tab switches (hidden), pastes and reconnects', () => {
    expect(
      countEvents([
        { type: 'TAB_HIDDEN' },
        { type: 'TAB_VISIBLE' },
        { type: 'TAB_HIDDEN' },
        { type: 'PASTE' },
        { type: 'RECONNECT' },
        { type: 'TIME_WARNING' },
      ]),
    ).toEqual({ tabSwitches: 2, pastes: 1, reconnects: 1 });
  });
});

describe('pdfSafe', () => {
  it('keeps everything the embedded Unicode font can draw', () => {
    expect(pdfSafe('Café — “quoted” • 5€ ₹200')).toBe('Café — “quoted” • 5€ ₹200');
    expect(pdfSafe('Łukasz Wiśniewski · Ζωή · Дмитрий · Đặng · Çelik')).toBe(
      'Łukasz Wiśniewski · Ζωή · Дмитрий · Đặng · Çelik',
    );
  });

  it('replaces characters without a glyph and control characters', () => {
    expect(pdfSafe('日本 ok 🙂')).toBe('?? ok ?');
    expect(pdfSafe('a\tb\nc\u0007\u0085')).toBe('a b\nc??');
  });
});
