import { describe, expect, it } from 'vitest';

import { completionCopy } from '../completion';

// F09-S11 — the completion screen's wording, by how the interview ended.

describe('completionCopy', () => {
  it('completed: thanks the candidate and explains the next steps', () => {
    const copy = completionCopy({ status: 'COMPLETED', endReason: 'QUESTIONS_EXHAUSTED' });
    expect(copy.tone).toBe('done');
    expect(copy.title).toMatch(/complete/);
    expect(copy.body.join(' ')).toMatch(/hiring team/);
    expect(copy.body.join(' ')).toMatch(/close this window/);
  });

  it.each([
    ['TIME_UP', /time .* ran out/],
    ['CANDIDATE_ENDED', /You ended the interview/],
  ] as const)('completed with %s says why', (endReason, why) => {
    const copy = completionCopy({ status: 'COMPLETED', endReason });
    expect(copy.tone).toBe('done');
    expect(copy.body[0]).toMatch(why);
  });

  it('abandoned: says it was closed and who to contact', () => {
    const copy = completionCopy({ status: 'ABANDONED', endReason: 'INACTIVITY' });
    expect(copy).toMatchObject({ tone: 'closed', title: 'This interview was closed' });
    expect(copy.body.join(' ')).toMatch(/contact the hiring team/);
  });

  it('terminated: ended, with who to contact', () => {
    const copy = completionCopy({ status: 'TERMINATED', endReason: 'POLICY_VIOLATION' });
    expect(copy.tone).toBe('closed');
    expect(copy.body.join(' ')).toMatch(/contact the hiring team/);
  });

  it('never comments on how the candidate did', () => {
    for (const status of ['COMPLETED', 'ABANDONED', 'TERMINATED'] as const) {
      const text = Object.values(completionCopy({ status, endReason: null }))
        .flat()
        .join(' ');
      expect(text).not.toMatch(/score|result|passed|failed|well done|great job/i);
    }
  });
});
