import { TEMPLATE_MAX_SIGNALS } from '@aiinterviewer/shared';
import { describe, expect, it } from 'vitest';

import { editErrorMessage } from '../errors';
import { TemplateEditError } from '../edit';
import {
  EMPTY_QUESTION,
  newSectionFormSchema,
  questionFormSchema,
  questionFormValues,
  sectionFormSchema,
} from '../forms';

// F08-S9 — editor forms reuse the shared edit rules.

const valid = {
  ...EMPTY_QUESTION,
  text: 'How do you design an index?',
  intent: 'Database depth',
  expectedSignals: 'Explains B-trees\n\nMentions write cost',
};

const messages = (result: {
  success: boolean;
  error?: { issues: { message: string; path: PropertyKey[] }[] };
}) => result.error?.issues.map((i) => `${i.path.join('.')}: ${i.message}`) ?? [];

describe('questionFormSchema', () => {
  it('turns lines into lists', () => {
    expect(questionFormSchema.parse(valid)).toMatchObject({
      expectedSignals: ['Explains B-trees', 'Mentions write cost'],
      followUpHints: [],
    });
  });

  it('reports list problems on the textarea itself, with line numbers', () => {
    expect(messages(questionFormSchema.safeParse({ ...valid, expectedSignals: '  ' }))).toEqual([
      'expectedSignals: Add at least one signal',
    ]);
    const tooMany = Array.from({ length: TEMPLATE_MAX_SIGNALS + 1 }, (_, i) => `s${i}`).join('\n');
    expect(messages(questionFormSchema.safeParse({ ...valid, expectedSignals: tooMany }))).toEqual([
      `expectedSignals: At most ${TEMPLATE_MAX_SIGNALS} signals`,
    ]);
    const long = `ok\n${'x'.repeat(201)}`;
    expect(messages(questionFormSchema.safeParse({ ...valid, followUpHints: long }))).toEqual([
      'followUpHints: Line 2: At most 200 characters',
    ]);
  });

  it('round-trips a stored question', () => {
    const values = questionFormValues({
      text: 'Q',
      intent: 'I',
      difficulty: 'HARD',
      expectedSignals: ['a', 'b'],
      followUpHints: ['c'],
    });
    expect(values.expectedSignals).toBe('a\nb');
    expect(questionFormSchema.parse(values)).toEqual({
      text: 'Q',
      intent: 'I',
      difficulty: 'HARD',
      expectedSignals: ['a', 'b'],
      followUpHints: ['c'],
    });
  });
});

describe('section forms', () => {
  it('reads typed minutes and applies the shared limits', () => {
    expect(sectionFormSchema.parse({ title: ' Intro ', timeBudgetMinutes: '7' })).toEqual({
      title: 'Intro',
      timeBudgetMinutes: 7,
    });
    expect(messages(sectionFormSchema.safeParse({ title: 'x', timeBudgetMinutes: '' }))).toEqual([
      'timeBudgetMinutes: Enter the minutes',
    ]);
    expect(messages(sectionFormSchema.safeParse({ title: 'x', timeBudgetMinutes: '500' }))).toEqual(
      ['timeBudgetMinutes: At most 120 minutes'],
    );
  });

  it('maps the "General" choice to a null skill', () => {
    const base = { title: 'Warm-up', timeBudgetMinutes: '3', question: valid };
    expect(newSectionFormSchema.parse({ ...base, skillId: '' }).skillId).toBeNull();
    const id = '0b6f1c8e-7c1a-4d5e-9f3a-2b1c0d9e8f7a';
    expect(newSectionFormSchema.parse({ ...base, skillId: id }).skillId).toBe(id);
  });
});

describe('editErrorMessage', () => {
  it('uses the message of edit and API errors', () => {
    expect(editErrorMessage(new TemplateEditError('Gone'))).toBe('Gone');
    expect(editErrorMessage(new Error('Changed by someone else'))).toBe('Changed by someone else');
    expect(editErrorMessage('??')).toBe('Something went wrong. Try again.');
  });
});
