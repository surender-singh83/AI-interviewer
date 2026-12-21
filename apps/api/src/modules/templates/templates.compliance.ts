import type { ComplianceFlag, ProtectedCharacteristic } from '@aiinterviewer/shared';

import type {
  QuestionComplianceInput,
  QuestionComplianceOutput,
} from '../llm/prompts/question-compliance/v1';

import type { TemplateContent } from './templates.plan';

// Bias / compliance check on generated questions (F08-S5). Two layers: a deterministic rule list
// (always runs, explainable, catches the obvious cases) and the `question-compliance` AI review
// (catches indirect wording). Flags are stored on each question for the recruiter to resolve.

/**
 * Wording that asks about a protected characteristic. Phrased about the candidate to keep false
 * positives low; a flag is a prompt for human review, not an automatic rejection.
 */
const RULES: { category: ProtectedCharacteristic; pattern: RegExp }[] = [
  {
    category: 'AGE',
    pattern:
      /\b(how old|your age|age are you|(date|year) of birth|when were you born|born in (the )?(19|20)\d\d|graduat\w* (recently|year)|digital native|young and energetic|too old)\b/i,
  },
  {
    category: 'GENDER',
    pattern: /\b(your gender|gender identity|are you (a )?(man|woman|male|female)|transgender)\b/i,
  },
  {
    category: 'SEXUAL_ORIENTATION',
    pattern: /\b(sexual orientation|are you (gay|lesbian|straight))\b/i,
  },
  {
    category: 'RELIGION',
    pattern:
      /\b(religio\w*|your faith|church|mosque|temple|synagogue|do you pray|religious holidays?|sabbath|ramadan)\b/i,
  },
  {
    category: 'ETHNICITY',
    pattern: /\b(your (race|ethnicity|ethnic (background|origin))|skin colou?r|caste)\b/i,
  },
  {
    category: 'NATIONALITY',
    pattern:
      /\b(your nationality|national origin|where are you (originally )?from|country of origin|native country|native (english )?speaker|mother tongue|accent)\b/i,
  },
  {
    category: 'MARITAL_FAMILY_STATUS',
    pattern:
      /\b(marital status|are you (married|single|divorced|engaged)|(your|their) (spouse|husband|wife|girlfriend|boyfriend)|(have|plan to have|want|planning) (any )?(kids|children|a family)|childcare|family commitments|maiden name)\b/i,
  },
  { category: 'PREGNANCY', pattern: /\b(pregnan\w*|maternity|paternity)\b/i },
  {
    category: 'HEALTH_DISABILITY',
    pattern:
      /\b(your (health|disabilit\w*|medical (history|condition))|any disabilit\w*|are you disabled|chronic (illness|condition)|mental health (issues|condition|history)|sick (days|leave) (did|have) you|medications? (do|are) you)\b/i,
  },
  {
    category: 'POLITICAL_VIEWS',
    pattern:
      /\b(who did you vote|how do you vote|political (views|party|affiliation|beliefs)|union member\w*)\b/i,
  },
];

/** The question fields the checks read; generated, edited and regenerated questions all fit. */
export type ContentQuestion = Pick<
  TemplateContent['sections'][number]['questions'][number],
  'text' | 'intent' | 'expectedSignals' | 'followUpHints'
>;

/** Anything shaped like sections of questions (a whole plan, or just the edited questions). */
interface QuestionGroups {
  sections: { questions: ContentQuestion[] }[];
}

/** All the text of a question that a candidate or scorer would see. */
function questionText(q: ContentQuestion): string {
  return [q.text, q.intent, ...q.expectedSignals, ...q.followUpHints].join('\n');
}

/** Flags from the rule list; `reason` quotes the matched wording. */
export function ruleFlags(q: ContentQuestion): ComplianceFlag[] {
  const text = questionText(q);
  return RULES.flatMap(({ category, pattern }) => {
    const match = pattern.exec(text);
    return match ? [{ category, source: 'RULE' as const, reason: `Mentions "${match[0]}".` }] : [];
  });
}

/** Questions in plan order with keys Q1, Q2, … for the AI review. */
export function buildComplianceInput(
  jobTitle: string,
  content: QuestionGroups,
): QuestionComplianceInput {
  return {
    jobTitle,
    questions: content.sections
      .flatMap((s) => s.questions)
      .map((q, i) => ({
        key: `Q${i + 1}`,
        text: q.text,
        intent: q.intent,
        expectedSignals: q.expectedSignals,
        followUpHints: q.followUpHints,
      })),
  };
}

/** Input-dependent rule for the AI answer (goes to the repair turn): only known question keys. */
export function checkComplianceAnswer(
  answer: QuestionComplianceOutput,
  input: QuestionComplianceInput,
): string[] {
  const known = new Set(input.questions.map((q) => q.key));
  return answer.flags
    .map((f, i) =>
      known.has(f.questionKey)
        ? null
        : `flags.${i}.questionKey: ${f.questionKey} is not one of the questions.`,
    )
    .filter((p): p is string => p !== null);
}

/**
 * Flags per question, in plan order (keys Q1, Q2, … as in `buildComplianceInput`): rule flags
 * plus the AI review's flags (a repeated category from the same source is kept once).
 */
export function complianceFlagsFor(
  questions: ContentQuestion[],
  ai: QuestionComplianceOutput,
): ComplianceFlag[][] {
  const aiByKey = new Map<string, ComplianceFlag[]>();
  for (const f of ai.flags) {
    const list = aiByKey.get(f.questionKey) ?? [];
    list.push({ category: f.category, source: 'AI', reason: f.reason });
    aiByKey.set(f.questionKey, list);
  }
  return questions.map((q, i) => {
    const seen = new Set<string>();
    return [...ruleFlags(q), ...(aiByKey.get(`Q${i + 1}`) ?? [])].filter((f) => {
      const id = `${f.source}:${f.category}`;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  });
}

/** Content with `complianceFlags` on every question. */
export function applyComplianceFlags(content: TemplateContent, ai: QuestionComplianceOutput) {
  const flags = complianceFlagsFor(
    content.sections.flatMap((s) => s.questions),
    ai,
  );
  let index = 0;
  return {
    ...content,
    sections: content.sections.map((section) => ({
      ...section,
      questions: section.questions.map((q) => ({ ...q, complianceFlags: flags[index++]! })),
    })),
  };
}

export type CheckedTemplateContent = ReturnType<typeof applyComplianceFlags>;
