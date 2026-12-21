import {
  TEMPLATE_MAX_QUESTIONS_PER_SECTION,
  type Template,
  type TemplateSectionInput,
} from '@aiinterviewer/shared';
import { describe, expect, it } from 'vitest';

import {
  addQuestion,
  addSection,
  linesToList,
  listToLines,
  moveQuestion,
  moveQuestionToSection,
  moveSection,
  removeQuestion,
  removeSection,
  TemplateEditError,
  toSectionsInput,
  updateQuestion,
  updateSection,
  type QuestionFields,
} from '../edit';

// F08-S9 — the editor rewrites the whole section list for PATCH /templates/:id.

const fields = (text: string): QuestionFields => ({
  text,
  intent: 'why',
  difficulty: 'MEDIUM',
  expectedSignals: ['signal'],
  followUpHints: [],
});

const plan = (): TemplateSectionInput[] => [
  {
    id: 's1',
    title: 'One',
    timeBudgetMinutes: 10,
    questions: [
      { id: 'a', ...fields('A') },
      { id: 'b', ...fields('B') },
    ],
  },
  { id: 's2', title: 'Two', timeBudgetMinutes: 5, questions: [{ id: 'c', ...fields('C') }] },
];

const ids = (sections: TemplateSectionInput[]) =>
  sections.map((s) => `${s.id ?? 'new'}:${s.questions.map((q) => q.id ?? q.text).join(',')}`);

describe('toSectionsInput', () => {
  it('keeps ids, order and content, and leaves skillId out so sections keep their skill', () => {
    const template = {
      sections: [
        {
          id: 's1',
          order: 0,
          skillId: 'skill',
          skillName: 'TypeScript',
          title: 'One',
          timeBudgetMinutes: 10,
          questions: [
            {
              id: 'a',
              order: 0,
              ...fields('A'),
              isAiGenerated: true,
              editedByUser: false,
              complianceFlags: [],
            },
          ],
        },
      ],
    } as Pick<Template, 'sections'>;
    expect(toSectionsInput(template)).toEqual([
      { id: 's1', title: 'One', timeBudgetMinutes: 10, questions: [{ id: 'a', ...fields('A') }] },
    ]);
    expect(toSectionsInput(template)[0]).not.toHaveProperty('skillId');
  });
});

describe('question edits', () => {
  it('updates a question in place and keeps its id', () => {
    const next = updateQuestion(plan(), 'b', fields('B2'));
    expect(next[0]!.questions[1]).toEqual({ id: 'b', ...fields('B2') });
    expect(ids(next)).toEqual(ids(plan()));
  });

  it('adds a question (no id) at the end of a section, within the limit', () => {
    expect(ids(addQuestion(plan(), 's2', fields('D')))).toEqual(['s1:a,b', 's2:c,D']);
    const full = plan();
    full[1]!.questions = Array.from({ length: TEMPLATE_MAX_QUESTIONS_PER_SECTION }, (_, i) => ({
      id: `q${i}`,
      ...fields(String(i)),
    }));
    expect(() => addQuestion(full, 's2', fields('X'))).toThrow(TemplateEditError);
  });

  it('removes a question, and its section when it was the last one', () => {
    expect(ids(removeQuestion(plan(), 'a'))).toEqual(['s1:b', 's2:c']);
    expect(ids(removeQuestion(plan(), 'c'))).toEqual(['s1:a,b']);
  });

  it('moves a question up and down inside its section (no-op at the edges)', () => {
    expect(ids(moveQuestion(plan(), 'b', -1))).toEqual(['s1:b,a', 's2:c']);
    expect(ids(moveQuestion(plan(), 'a', 1))).toEqual(['s1:b,a', 's2:c']);
    expect(ids(moveQuestion(plan(), 'a', -1))).toEqual(ids(plan()));
    expect(ids(moveQuestion(plan(), 'b', 1))).toEqual(ids(plan()));
  });

  it('moves a question to the end of another section, never emptying its own', () => {
    expect(ids(moveQuestionToSection(plan(), 'a', 's2'))).toEqual(['s1:b', 's2:c,a']);
    expect(() => moveQuestionToSection(plan(), 'c', 's1')).toThrow(/at least one question/);
    expect(ids(moveQuestionToSection(plan(), 'a', 's1'))).toEqual(ids(plan()));
  });

  it('explains when the question is gone', () => {
    expect(() => updateQuestion(plan(), 'zzz', fields('x'))).toThrow(/no longer in the plan/);
  });
});

describe('section edits', () => {
  it('renames and re-times a section', () => {
    const next = updateSection(plan(), 's2', { title: 'Wrap-up', timeBudgetMinutes: 3 });
    expect(next[1]).toMatchObject({ id: 's2', title: 'Wrap-up', timeBudgetMinutes: 3 });
  });

  it('moves sections and keeps the last one', () => {
    expect(ids(moveSection(plan(), 's2', -1))).toEqual(['s2:c', 's1:a,b']);
    expect(ids(moveSection(plan(), 's1', -1))).toEqual(ids(plan()));
    expect(ids(removeSection(plan(), 's1'))).toEqual(['s2:c']);
    expect(() => removeSection(removeSection(plan(), 's1'), 's2')).toThrow(/at least one section/);
  });

  it('adds a section with its skill and first question', () => {
    const next = addSection(plan(), {
      title: 'Three',
      timeBudgetMinutes: 4,
      skillId: null,
      question: fields('E'),
    });
    expect(next[2]).toEqual({
      title: 'Three',
      timeBudgetMinutes: 4,
      skillId: null,
      questions: [fields('E')],
    });
  });
});

describe('lines', () => {
  it('turns textarea lines into a list and back', () => {
    expect(linesToList(' one \r\n\n two\n  ')).toEqual(['one', 'two']);
    expect(listToLines(['one', 'two'])).toBe('one\ntwo');
  });
});
