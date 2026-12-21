import { describe, expect, it } from 'vitest';

import { ValidationError } from '../../../lib/errors';
import {
  applyEdit,
  approvalProblems,
  flaggedQuestionCount,
  type CurrentTemplate,
  type JobSkillRef,
} from '../templates.edit';

// F08-S6/S7 — pure edit and approval rules.

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const skills: JobSkillRef[] = [
  { id: id(901), name: 'TypeScript', mustHave: true },
  { id: id(902), name: 'PostgreSQL', mustHave: false },
];

const question = (n: number, overrides: Record<string, unknown> = {}) => ({
  id: id(n),
  order: 0,
  text: `Question ${n}?`,
  intent: `Intent ${n}.`,
  difficulty: 'MEDIUM' as const,
  expectedSignals: ['Concrete example'],
  followUpHints: [] as string[],
  isAiGenerated: true,
  editedByUser: false,
  complianceFlags: [] as unknown,
  ...overrides,
});

function current(): CurrentTemplate {
  return {
    sections: [
      {
        id: id(1),
        order: 0,
        skillId: id(901),
        skillName: 'TypeScript',
        title: 'TypeScript',
        timeBudgetMinutes: 10,
        questions: [
          question(11),
          question(12, {
            complianceFlags: [{ category: 'AGE', source: 'AI', reason: 'Asks about age.' }],
          }),
        ],
      },
      {
        id: id(2),
        order: 1,
        skillId: null,
        skillName: 'PostgreSQL', // skill edited away on the job: only the snapshot remains
        title: 'PostgreSQL',
        timeBudgetMinutes: 10,
        questions: [question(21)],
      },
    ],
    rubric: [
      {
        id: id(31),
        skillId: id(901),
        skillName: 'TypeScript',
        description: 'TS',
        level1: 'weak',
        level3: 'ok',
        level5: 'strong',
        weight: 5,
      },
      {
        id: id(32),
        skillId: null,
        skillName: 'PostgreSQL',
        description: 'PG',
        level1: 'weak',
        level3: 'ok',
        level5: 'strong',
        weight: 3,
      },
    ],
  };
}

type Q = CurrentTemplate['sections'][number]['questions'][number];

/** The edit-request form of the current sections. */
const sectionsInput = (t: CurrentTemplate) =>
  t.sections.map((s) => ({
    id: s.id as string | undefined,
    title: s.title,
    timeBudgetMinutes: s.timeBudgetMinutes,
    questions: s.questions.map((q: Q) => ({
      id: q.id as string | undefined,
      text: q.text,
      intent: q.intent,
      difficulty: q.difficulty,
      expectedSignals: q.expectedSignals,
      followUpHints: q.followUpHints,
    })),
  }));

function issuesOf(fn: () => unknown) {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(ValidationError);
    return ((err as ValidationError).details as { path: string }[]).map((i) => i.path);
  }
  throw new Error('expected a ValidationError');
}

describe('applyEdit (S6)', () => {
  it('keeps unchanged questions as they are, flags included, and needs no review', () => {
    const t = current();
    const result = applyEdit(t, { sections: sectionsInput(t) }, skills);
    expect(result.needsReview).toEqual([]);
    const q12 = result.sections![0]!.questions[1]!;
    expect(q12).toMatchObject({ id: id(12), editedByUser: false, isAiGenerated: true });
    expect(q12.complianceFlags).toHaveLength(1);
    // Skill snapshot kept when skillId is omitted, even though the job skill is gone.
    expect(result.sections![1]).toMatchObject({ skillId: null, skillName: 'PostgreSQL' });
    expect(result.rubric).toBeUndefined();
  });

  it('marks reworded questions as edited, clears their flags and sends them for review', () => {
    const t = current();
    const input = sectionsInput(t);
    input[0]!.questions[1]!.text = 'How do you keep types and validation in sync?';
    const result = applyEdit(t, { sections: input }, skills);
    const q12 = result.sections![0]!.questions[1]!;
    expect(q12).toMatchObject({ id: id(12), editedByUser: true, complianceFlags: [] });
    expect(result.needsReview).toEqual([q12]);
  });

  it('counts a difficulty change as an edit without a new review', () => {
    const t = current();
    const input = sectionsInput(t);
    input[0]!.questions[0]!.difficulty = 'HARD';
    const result = applyEdit(t, { sections: input }, skills);
    expect(result.sections![0]!.questions[0]).toMatchObject({ editedByUser: true });
    expect(result.needsReview).toEqual([]);
  });

  it('adds new questions and sections as recruiter-written, reorders and moves questions', () => {
    const t = current();
    const [ts, pg] = sectionsInput(t);
    const result = applyEdit(
      t,
      {
        sections: [
          // Sections swapped, and question 11 moved from TypeScript to PostgreSQL.
          { ...pg!, questions: [...pg!.questions, ts!.questions[0]!] },
          {
            title: 'Warm-up',
            timeBudgetMinutes: 2,
            questions: [
              {
                text: 'What are you working on?',
                intent: 'Warm-up.',
                difficulty: 'EASY',
                expectedSignals: ['Recent work'],
                followUpHints: [],
              },
            ],
          },
        ],
      },
      skills,
    );
    const [first, second] = result.sections!;
    expect(first).toMatchObject({ id: id(2), order: 0 });
    expect(first!.questions.map((q) => [q.id, q.order])).toEqual([
      [id(21), 0],
      [id(11), 1],
    ]);
    expect(second).toMatchObject({ order: 1, skillId: null, skillName: null, title: 'Warm-up' });
    expect(second!.id).toBeUndefined();
    expect(second!.questions[0]).toMatchObject({ isAiGenerated: false, editedByUser: true });
    expect(result.needsReview).toEqual([second!.questions[0]]);
  });

  it('sets, clears and validates section skills', () => {
    const t = current();
    const input = sectionsInput(t);
    const result = applyEdit(
      t,
      {
        sections: [
          { ...input[0]!, skillId: null },
          { ...input[1]!, skillId: id(902) },
        ],
      },
      skills,
    );
    expect(result.sections![0]).toMatchObject({ skillId: null, skillName: null });
    expect(result.sections![1]).toMatchObject({ skillId: id(902), skillName: 'PostgreSQL' });

    expect(
      issuesOf(() => applyEdit(t, { sections: [{ ...input[0]!, skillId: id(999) }] }, skills)),
    ).toEqual(['sections.0.skillId']);
  });

  it('rejects ids from outside the template', () => {
    const t = current();
    const input = sectionsInput(t);
    input[1]!.id = id(777);
    input[0]!.questions[0]!.id = id(778);
    expect(issuesOf(() => applyEdit(t, { sections: input }, skills))).toEqual([
      'sections.0.questions.0.id',
      'sections.1.id',
    ]);
  });

  it('edits, adds and validates rubric criteria; the recruiter may change the weight', () => {
    const t = current();
    const level = { description: 'd', level1: 'a', level3: 'b', level5: 'c' };
    const result = applyEdit(
      t,
      {
        rubric: [
          { id: id(31), ...level, weight: 4 },
          { skillId: id(902), ...level, weight: 2 },
        ],
      },
      skills,
    );
    expect(result.sections).toBeUndefined();
    expect(result.rubric).toEqual([
      { id: id(31), skillId: id(901), skillName: 'TypeScript', ...level, weight: 4 },
      { skillId: id(902), skillName: 'PostgreSQL', ...level, weight: 2 },
    ]);

    // PostgreSQL already has criterion 32, so a second one for the same skill is rejected.
    expect(
      issuesOf(() =>
        applyEdit(
          t,
          {
            rubric: [
              { id: id(32), ...level, weight: 3 },
              { skillId: id(902), ...level, weight: 3 },
              { id: id(555), ...level, weight: 3 },
            ],
          },
          skills,
        ),
      ),
    ).toEqual(['rubric.1.skillId', 'rubric.2.id']);
  });
});

describe('approvalProblems (S7)', () => {
  const settings = { durationMinutes: 30, maxQuestions: 8, allowFollowUps: true };

  it('accepts a plan that fits the job', () => {
    expect(approvalProblems(current(), settings, skills)).toEqual([]);
  });

  it('reports time, question cap, rubric gaps and missing must-haves', () => {
    const t = current();
    t.rubric = t.rubric.filter((c) => c.skillName !== 'PostgreSQL');
    t.sections = [t.sections[1]!];
    expect(
      approvalProblems(t, { durationMinutes: 5, maxQuestions: 0, allowFollowUps: true }, skills),
    ).toEqual([
      'Section times add up to 10 minutes; the interview lasts 5.',
      'The plan has 1 questions; the job allows 0.',
      'Skill "PostgreSQL" has questions but no rubric criterion.',
      'Must-have skill "TypeScript" has no section.',
    ]);
  });

  it('matches skills by name, so the snapshot still counts after job skills were re-saved', () => {
    const renamed = [{ id: id(950), name: 'typescript ', mustHave: true }];
    expect(approvalProblems(current(), settings, renamed)).toEqual([]);
  });

  it('rejects follow-up hints when follow-ups are off, and empty plans', () => {
    const t = current();
    t.sections[0]!.questions[0]!.followUpHints = ['Ask why'];
    expect(approvalProblems(t, { ...settings, allowFollowUps: false }, skills)).toEqual([
      'Follow-ups are turned off for this job; remove the follow-up hints.',
    ]);
    expect(approvalProblems({ sections: [], rubric: [] }, settings, [])).toEqual([
      'The plan has no sections.',
    ]);
  });
});

describe('flaggedQuestionCount', () => {
  it('counts questions with at least one flag', () => {
    expect(flaggedQuestionCount(current())).toBe(1);
  });
});
