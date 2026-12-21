import { describe, expect, it } from 'vitest';

import {
  createReviewNoteRequestSchema,
  jobResultsQuerySchema,
  recordDecisionRequestSchema,
} from '../reports';

const SKILL = '00000000-0000-4000-8000-000000000001';

describe('recordDecisionRequestSchema', () => {
  it('trims the note and stores a blank one as null', () => {
    expect(
      recordDecisionRequestSchema.parse({ decision: 'ADVANCE', note: '  Good fit. ' }),
    ).toEqual({
      decision: 'ADVANCE',
      note: 'Good fit.',
    });
    expect(recordDecisionRequestSchema.parse({ decision: 'HOLD', note: '   ' }).note).toBeNull();
    expect(recordDecisionRequestSchema.parse({ decision: 'REJECT' }).note).toBeNull();
  });

  it('rejects unknown decisions, extra fields and long notes', () => {
    expect(recordDecisionRequestSchema.safeParse({ decision: 'MAYBE' }).success).toBe(false);
    expect(recordDecisionRequestSchema.safeParse({ decision: 'HOLD', x: 1 }).success).toBe(false);
    expect(
      recordDecisionRequestSchema.safeParse({ decision: 'HOLD', note: 'x'.repeat(2001) }).success,
    ).toBe(false);
  });
});

describe('createReviewNoteRequestSchema', () => {
  it('needs a non-blank body of at most 5,000 characters', () => {
    expect(createReviewNoteRequestSchema.parse({ body: ' Note ' }).body).toBe('Note');
    expect(createReviewNoteRequestSchema.safeParse({ body: '  ' }).success).toBe(false);
    expect(createReviewNoteRequestSchema.safeParse({ body: 'x'.repeat(5001) }).success).toBe(false);
  });
});

describe('jobResultsQuerySchema', () => {
  it('defaults to overall score, best first', () => {
    expect(jobResultsQuerySchema.parse({})).toEqual({
      page: 1,
      pageSize: 20,
      sort: 'overall',
      order: 'desc',
    });
  });

  it('needs a skill to sort by skill', () => {
    const res = jobResultsQuerySchema.safeParse({ sort: 'skill' });
    expect(res.success).toBe(false);
    expect(res.error?.issues[0]?.path).toEqual(['skillId']);
    expect(
      jobResultsQuerySchema.parse({ sort: 'skill', skillId: SKILL, order: 'asc' }),
    ).toMatchObject({ sort: 'skill', skillId: SKILL, order: 'asc' });
  });
});
