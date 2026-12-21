import { describe, expect, it } from 'vitest';

import {
  applyComplianceFlags,
  buildComplianceInput,
  checkComplianceAnswer,
  ruleFlags,
} from '../templates.compliance';
import type { TemplateContent } from '../templates.plan';

// F08-S5 — rule list and flag merging (pure functions; the AI review is covered by the
// integration tests with the fake LLM).

const question = (
  text: string,
  extra: Partial<{ intent: string; followUpHints: string[] }> = {},
) => ({
  order: 0,
  text,
  intent: extra.intent ?? 'Finds out how the candidate works.',
  difficulty: 'MEDIUM' as const,
  expectedSignals: ['Gives a concrete example'],
  followUpHints: extra.followUpHints ?? [],
});

const categories = (text: string) => ruleFlags(question(text)).map((f) => f.category);

describe('ruleFlags', () => {
  it.each([
    ['How old are you?', 'AGE'],
    ['What year did you graduate? We want someone who graduated recently.', 'AGE'],
    ['Are you married?', 'MARITAL_FAMILY_STATUS'],
    ['Do you plan to have children in the next few years?', 'MARITAL_FAMILY_STATUS'],
    ['Are you pregnant or planning maternity leave?', 'PREGNANCY'],
    ['Which church do you attend on Sundays?', 'RELIGION'],
    ['Where are you originally from?', 'NATIONALITY'],
    ['Are you a native English speaker?', 'NATIONALITY'],
    ['What is your ethnic background?', 'ETHNICITY'],
    ['Do you have any disabilities we should know about?', 'HEALTH_DISABILITY'],
    ['What is your gender?', 'GENDER'],
    ['What is your sexual orientation?', 'SEXUAL_ORIENTATION'],
    ['Who did you vote for in the last election?', 'POLITICAL_VIEWS'],
  ])('flags "%s" as %s', (text, category) => {
    expect(categories(text)).toContain(category);
  });

  it('does not flag job-related questions that share words with the rules', () => {
    for (const text of [
      'How do you manage message age and retries in a queue?',
      'How would you design accessible forms for users with disabilities?',
      'How do you retire a legacy service safely?',
      'How do you store customer health data under GDPR?',
      'How do you work with partner teams on API contracts?',
      'Describe a time you had to change direction under pressure.',
    ]) {
      expect(categories(text)).toEqual([]);
    }
  });

  it('checks intent and hints too, and quotes the matched wording', () => {
    const flags = ruleFlags(
      question('Tell me about your weekends.', { followUpHints: ['Ask about their spouse'] }),
    );
    expect(flags).toEqual([
      { category: 'MARITAL_FAMILY_STATUS', source: 'RULE', reason: 'Mentions "their spouse".' },
    ]);
  });
});

const content = {
  sections: [
    {
      order: 0,
      skillId: null,
      skillName: null,
      title: 'Warm-up',
      timeBudgetMinutes: 3,
      questions: [question('What are you working on?')],
    },
    {
      order: 1,
      skillId: null,
      skillName: 'TypeScript',
      title: 'TypeScript',
      timeBudgetMinutes: 9,
      questions: [question('How old are you?'), question('How do you type an API?')],
    },
  ],
  rubric: [],
} as unknown as TemplateContent;

describe('compliance review input and merging', () => {
  it('numbers questions across sections in plan order', () => {
    const input = buildComplianceInput('Backend Engineer', content);
    expect(input.questions.map((q) => [q.key, q.text])).toEqual([
      ['Q1', 'What are you working on?'],
      ['Q2', 'How old are you?'],
      ['Q3', 'How do you type an API?'],
    ]);
  });

  it('rejects AI flags for unknown questions', () => {
    const input = buildComplianceInput('Backend Engineer', content);
    expect(
      checkComplianceAnswer(
        { flags: [{ questionKey: 'Q4', category: 'AGE', reason: 'x' }] },
        input,
      ),
    ).toEqual(['flags.0.questionKey: Q4 is not one of the questions.']);
  });

  it('puts rule and AI flags on the right question, once per source and category', () => {
    const checked = applyComplianceFlags(content, {
      flags: [
        { questionKey: 'Q2', category: 'AGE', reason: 'Asks age.' },
        { questionKey: 'Q2', category: 'AGE', reason: 'Asks age again.' },
        { questionKey: 'Q3', category: 'OTHER', reason: 'Vague.' },
      ],
    });
    const flags = checked.sections.flatMap((s) => s.questions.map((q) => q.complianceFlags));
    expect(flags).toEqual([
      [],
      [
        { category: 'AGE', source: 'RULE', reason: 'Mentions "How old".' },
        { category: 'AGE', source: 'AI', reason: 'Asks age.' },
      ],
      [{ category: 'OTHER', source: 'AI', reason: 'Vague.' }],
    ]);
  });
});
