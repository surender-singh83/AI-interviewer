import { describe, expect, it } from 'vitest';

import { UNTRUSTED_INPUT_RULE } from '../guardrails';
import { createDefaultPromptRegistry, PROMPT_IDS } from '../prompts';
import type {
  QuestionComplianceInput,
  QuestionComplianceOutput,
} from '../prompts/question-compliance/v1';

// F08-S5 — the question-compliance prompt (second pass over generated questions).

const prompt = createDefaultPromptRegistry().get<QuestionComplianceInput, QuestionComplianceOutput>(
  PROMPT_IDS.questionCompliance,
  1,
);

const input: QuestionComplianceInput = {
  jobTitle: 'Senior Backend Engineer',
  questions: [
    {
      key: 'Q1',
      text: 'Describe a schema migration\nyou ran.',
      intent: 'Migration experience.',
      expectedSignals: ['Zero-downtime plan'],
      followUpHints: [],
    },
  ],
};

describe('question-compliance v1 prompt', () => {
  it('is a structured classification prompt with the untrusted-input rule', () => {
    expect(prompt).toMatchObject({ version: 1, model: 'classification', temperature: 0 });
    expect(prompt.output?.toolName).toBe('record_compliance_flags');
    expect(prompt.system).toContain(UNTRUSTED_INPUT_RULE);
    for (const word of ['age', 'religion', 'pregnancy', 'disability', 'Do not flag job-related']) {
      expect(prompt.system).toContain(word);
    }
  });

  it('sends the questions as one untrusted block, one line per field', () => {
    const user = prompt.buildUser(input);
    expect(user).toContain('<untrusted_input name="interview_questions">');
    expect(user).toContain('Q1: Describe a schema migration you ran.');
    expect(user).toContain('  follow-up hints: -');
  });

  it('accepts an empty list and rejects unknown categories or key formats', () => {
    const schema = prompt.output!.schema;
    expect(schema.safeParse({ flags: [] }).success).toBe(true);
    expect(
      schema.safeParse({ flags: [{ questionKey: 'Q1', category: 'HOBBIES', reason: 'x' }] })
        .success,
    ).toBe(false);
    expect(
      schema.safeParse({ flags: [{ questionKey: 'question 1', category: 'AGE', reason: 'x' }] })
        .success,
    ).toBe(false);
  });
});
