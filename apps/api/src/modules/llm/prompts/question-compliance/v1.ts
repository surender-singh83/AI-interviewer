import { PROTECTED_CHARACTERISTICS, protectedCharacteristicSchema } from '@aiinterviewer/shared';
import { z } from 'zod';

import { UNTRUSTED_INPUT_RULE, untrusted } from '../../guardrails';
import { definePrompt } from '../../prompt.registry';

// Second pass over generated interview questions (F08-S5): flags any that ask about, hint at or
// would let a scorer use a protected characteristic. Flags are shown to the recruiter, who decides;
// a deterministic rule list in code runs alongside this check.
// Version 1 — do not change in place once used; add v2 instead.

/** Questions are referenced by short keys (`Q1`, `Q2`, …) assigned by the caller. */
const questionKeySchema = z.string().regex(/^Q\d{1,3}$/, 'Use a question key such as Q1');

const input = z.object({
  jobTitle: z.string().min(1),
  questions: z
    .array(
      z.object({
        key: questionKeySchema,
        text: z.string().min(1),
        intent: z.string(),
        expectedSignals: z.array(z.string()),
        followUpHints: z.array(z.string()),
      }),
    )
    .min(1)
    .max(200),
});
export type QuestionComplianceInput = z.infer<typeof input>;

const output = z.object({
  /** Only questions with a problem; an empty list means every question is fine. */
  flags: z
    .array(
      z.object({
        questionKey: questionKeySchema,
        category: protectedCharacteristicSchema,
        /** One sentence for the recruiter: what is wrong and why. */
        reason: z.string().trim().min(1).max(300),
      }),
    )
    .max(200),
});
export type QuestionComplianceOutput = z.infer<typeof output>;

/** Keeps generated text on one line so a question cannot spill into the next one. */
const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim();

export const questionComplianceV1 = definePrompt<QuestionComplianceInput, QuestionComplianceOutput>(
  {
    id: 'question-compliance',
    version: 1,
    model: 'classification',
    feature: 'template-compliance',
    maxTokens: 2_000,
    temperature: 0,
    inputSchema: input,
    system: [
      'You review job interview questions for fairness and anti-discrimination compliance before a recruiter approves them.',
      'Flag a question when it, its intent, its expected signals or its follow-up hints:',
      '- ask about, hint at or invite the candidate to reveal a protected characteristic: age, gender, sexual orientation, religion, ethnicity or race, nationality or national origin, marital or family status (including children or plans to have them), pregnancy, health or disability, political views;',
      '- would let an evaluator reward or penalise such a characteristic, even indirectly (for example "graduated recently", "native speaker", "young and energetic team", "no family commitments", "cultural fit with our church community").',
      "Do not flag job-related questions that merely mention these words in a work context, for example designing accessible software for users with disabilities, or a GDPR question about handling customers' health data.",
      'Legitimate requirements are not protected characteristics: right to work, required certifications, availability for stated working hours, language skills the job needs.',
      `category: one of ${PROTECTED_CHARACTERISTICS.join(', ')}. reason: one short sentence the recruiter can act on.`,
      'Return one flag per problem; a question may have several. Return an empty list when nothing is wrong.',
      UNTRUSTED_INPUT_RULE,
      'Answer only by calling the record_compliance_flags tool.',
    ].join('\n'),
    buildUser: (i) =>
      [
        `Job title: ${oneLine(i.jobTitle).slice(0, 120)}`,
        'Questions to review:',
        untrusted(
          'interview_questions',
          i.questions
            .map((q) =>
              [
                `${q.key}: ${oneLine(q.text)}`,
                `  intent: ${oneLine(q.intent)}`,
                `  expected signals: ${q.expectedSignals.map(oneLine).join(' | ') || '-'}`,
                `  follow-up hints: ${q.followUpHints.map(oneLine).join(' | ') || '-'}`,
              ].join('\n'),
            )
            .join('\n'),
          60_000,
        ),
      ].join('\n'),
    output: {
      schema: output,
      toolName: 'record_compliance_flags',
      toolDescription:
        'Record the compliance problems found in the interview questions (empty if none).',
    },
  },
);
