import { describe, expect, it } from 'vitest';

import { countWords, messageRef, segmentTranscript } from '../evaluation.segments';

import { MESSAGES, Q_PG_1, Q_PG_2, RUBRIC, SECTIONS, SKILL_PG } from './fixtures';

// F10-S2 — transcript segmentation.

describe('segmentTranscript', () => {
  const segments = segmentTranscript({ rubric: RUBRIC, sections: SECTIONS, messages: MESSAGES });

  it('returns one segment per rubric criterion, in rubric order', () => {
    expect(segments.map((s) => s.criterion.skillName)).toEqual(['PostgreSQL', 'Node.js']);
  });

  it('groups messages by planned question, in question and transcript order', () => {
    const [pg] = segments;
    expect(pg!.questions.map((q) => q.questionId)).toEqual([Q_PG_1, Q_PG_2]);
    expect(pg!.questions[0]!.messages.map((m) => m.seq)).toEqual([1, 2, 3, 4]);
    expect(pg!.questions[1]!.messages.map((m) => m.seq)).toEqual([6, 7]);
  });

  it('leaves out system notes and messages not tied to a question (intro, closing)', () => {
    const seqs = segments.flatMap((s) => s.questions.flatMap((q) => q.messages.map((m) => m.seq)));
    expect(seqs).not.toContain(5);
    expect(seqs).not.toContain(8);
  });

  it('counts candidate words and marks a skill covered only with enough of them', () => {
    const [pg, node] = segments;
    expect(pg!.candidateWords).toBeGreaterThan(30);
    expect(pg!.covered).toBe(true);
    expect(node!.questions).toEqual([]); // never reached
    expect(node!.candidateWords).toBe(0);
    expect(node!.covered).toBe(false);
  });

  it('honours a custom minimum', () => {
    const strict = segmentTranscript(
      { rubric: RUBRIC, sections: SECTIONS, messages: MESSAGES },
      { minCandidateWords: 1_000 },
    );
    expect(strict[0]!.covered).toBe(false);
  });

  it('a short answer is not covered (insufficient data, not a low score)', () => {
    const short = MESSAGES.filter((m) => m.seq === 1 || m.seq === 7).map((m) => ({
      ...m,
      templateQuestionId: Q_PG_1,
    }));
    const [pg] = segmentTranscript({ rubric: RUBRIC, sections: SECTIONS, messages: short });
    expect(pg!.candidateWords).toBe(countWords('I would check the plan with EXPLAIN first.'));
    expect(pg!.covered).toBe(false);
  });

  it('falls back to the skill name when the skill id is gone (job skill deleted)', () => {
    const rubric = [{ ...RUBRIC[0]!, skillId: null, skillName: '  postgresql ' }];
    const sections = SECTIONS.map((s) => ({ ...s, skillId: null }));
    const [pg] = segmentTranscript({ rubric, sections, messages: MESSAGES });
    expect(pg!.questions.map((q) => q.questionId)).toEqual([Q_PG_1, Q_PG_2]);
  });

  it('gives a section to an id match before a name match, and never to two criteria', () => {
    const rubric = [
      { ...RUBRIC[1]!, id: 'by-name', skillId: null, skillName: 'PostgreSQL' },
      { ...RUBRIC[0]! },
    ];
    const result = segmentTranscript({ rubric, sections: SECTIONS, messages: MESSAGES });
    expect(result.find((s) => s.criterion.id === 'by-name')!.questions).toEqual([]);
    expect(result.find((s) => s.criterion.skillId === SKILL_PG)!.questions).toHaveLength(2);
  });

  it('ignores general sections (no skill) and handles an empty transcript', () => {
    const sections = [
      ...SECTIONS,
      { id: 'intro', order: 0, skillId: null, skillName: null, questions: [] },
    ];
    const result = segmentTranscript({ rubric: RUBRIC, sections, messages: [] });
    expect(result.every((s) => s.questions.length === 0 && !s.covered)).toBe(true);
  });
});

describe('messageRef', () => {
  it('is m + seq', () => {
    expect(messageRef(12)).toBe('m12');
  });
});
