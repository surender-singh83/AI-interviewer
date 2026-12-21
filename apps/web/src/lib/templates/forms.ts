import {
  rubricCriterionInputSchema,
  type RubricCriterion,
  templateQuestionInputSchema,
  templateSectionInputSchema,
  type TemplateQuestion,
} from '@aiinterviewer/shared';
import { z } from 'zod';

import { linesToList, listToLines, type QuestionFields } from './edit';

// Editor forms (F08-S9). The rules come from the shared edit schemas; these only adapt the shapes
// a form can hold (lists as one line per item, minutes as typed text).

const q = templateQuestionInputSchema.shape;
const s = templateSectionInputSchema.shape;

/** Any field value as text (forms hold strings; the output type differs from the input). */
const asText = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));

/** A textarea with one item per line, checked against the shared list schema. */
function linesField(list: z.ZodType<string[]>, what: string) {
  const lines = z.string().transform((text, ctx) => {
    const items = linesToList(text);
    const result = list.safeParse(items);
    if (result.success) return result.data;
    for (const issue of result.error.issues) {
      const [line] = issue.path;
      let message = issue.message;
      if (typeof line === 'number') message = `Line ${line + 1}: ${issue.message}`;
      else if (issue.code === 'too_small') message = `Add at least one ${what}`;
      else if (issue.code === 'too_big') message = `At most ${String(issue.maximum)} ${what}s`;
      ctx.addIssue({ code: 'custom', message });
    }
    return z.NEVER;
  });
  return z.preprocess(asText, lines);
}

export const questionFormSchema = z.object({
  text: q.text,
  intent: q.intent,
  difficulty: q.difficulty,
  expectedSignals: linesField(q.expectedSignals, 'signal'),
  followUpHints: linesField(q.followUpHints, 'follow-up'),
});
export type QuestionFormValues = z.input<typeof questionFormSchema>;

/** Typed minutes; empty means "not entered" so the shared rule's own message is shown. */
const minutesField = z.preprocess((v) => {
  const text = asText(v).trim();
  return text === '' ? undefined : Number(text);
}, s.timeBudgetMinutes);

export const sectionFormSchema = z.object({ title: s.title, timeBudgetMinutes: minutesField });
export type SectionFormValues = z.input<typeof sectionFormSchema>;

export const newSectionFormSchema = sectionFormSchema.extend({
  /** '' = general section, else a job skill id. */
  skillId: z.preprocess((v) => (v === '' || v == null ? null : v), z.uuid().nullable()),
  question: questionFormSchema,
});
export type NewSectionFormValues = z.input<typeof newSectionFormSchema>;

export const EMPTY_QUESTION: QuestionFormValues = {
  text: '',
  intent: '',
  difficulty: 'MEDIUM',
  expectedSignals: '',
  followUpHints: '',
};

export function questionFormValues(
  question: Pick<TemplateQuestion, keyof QuestionFields>,
): QuestionFormValues {
  return {
    text: question.text,
    intent: question.intent,
    difficulty: question.difficulty,
    expectedSignals: listToLines(question.expectedSignals),
    followUpHints: listToLines(question.followUpHints),
  };
}

const r = rubricCriterionInputSchema.shape;

/** A rubric criterion: what weak / adequate / strong answers look like, and its weight (1–5). */
export const criterionFormSchema = z.object({
  description: r.description,
  level1: r.level1,
  level3: r.level3,
  level5: r.level5,
  weight: z.preprocess((v) => Number(asText(v)), r.weight),
});
export type CriterionFormValues = z.input<typeof criterionFormSchema>;

export const newCriterionFormSchema = criterionFormSchema.extend({
  skillId: z.uuid({ error: 'Choose a skill' }),
});
export type NewCriterionFormValues = z.input<typeof newCriterionFormSchema>;

export function criterionFormValues(
  criterion: Pick<RubricCriterion, 'description' | 'level1' | 'level3' | 'level5' | 'weight'>,
): CriterionFormValues {
  const { description, level1, level3, level5, weight } = criterion;
  return { description, level1, level3, level5, weight: String(weight) };
}
