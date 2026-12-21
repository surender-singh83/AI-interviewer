import {
  type RubricCriterionInput,
  TEMPLATE_MAX_QUESTIONS_PER_SECTION,
  TEMPLATE_MAX_RUBRIC_CRITERIA,
  TEMPLATE_MAX_SECTIONS,
  type Template,
  type TemplateQuestionInput,
  type TemplateSectionInput,
} from '@aiinterviewer/shared';

// F08-S9: every editor action rewrites the plan as `PATCH /templates/:id { sections }`, which
// replaces the sections in the order sent (ids keep existing items). These helpers build that list.

/** The fields a recruiter edits on a question (the id is managed here). */
export type QuestionFields = Omit<TemplateQuestionInput, 'id'>;
export type SectionFields = Pick<TemplateSectionInput, 'title' | 'timeBudgetMinutes'>;
export type NewSectionFields = SectionFields & {
  /** A job skill id, or null for a general section. */
  skillId: string | null;
  question: QuestionFields;
};

/** The current plan as an edit request. `skillId` is left out so each section keeps its skill. */
export function toSectionsInput(template: Pick<Template, 'sections'>): TemplateSectionInput[] {
  return template.sections.map((s) => ({
    id: s.id,
    title: s.title,
    timeBudgetMinutes: s.timeBudgetMinutes,
    questions: s.questions.map((q) => ({
      id: q.id,
      text: q.text,
      intent: q.intent,
      difficulty: q.difficulty,
      expectedSignals: q.expectedSignals,
      followUpHints: q.followUpHints,
    })),
  }));
}

/** Thrown for an edit the plan cannot take (the UI disables these, so this is a safety net). */
export class TemplateEditError extends Error {}

function findQuestion(sections: TemplateSectionInput[], questionId: string) {
  for (const [s, section] of sections.entries()) {
    const q = section.questions.findIndex((x) => x.id === questionId);
    if (q !== -1) return { s, q };
  }
  throw new TemplateEditError('That question is no longer in the plan. Reload and try again.');
}

function findSection(sections: TemplateSectionInput[], sectionId: string) {
  const s = sections.findIndex((x) => x.id === sectionId);
  if (s === -1) throw new TemplateEditError('That section is no longer in the plan.');
  return s;
}

const swap = <T>(list: T[], i: number, j: number): T[] => {
  const next = [...list];
  [next[i], next[j]] = [next[j]!, next[i]!];
  return next;
};

const withSection = (
  sections: TemplateSectionInput[],
  s: number,
  change: (section: TemplateSectionInput) => TemplateSectionInput,
) => sections.map((section, i) => (i === s ? change(section) : section));

export function updateQuestion(
  sections: TemplateSectionInput[],
  questionId: string,
  fields: QuestionFields,
): TemplateSectionInput[] {
  const { s, q } = findQuestion(sections, questionId);
  return withSection(sections, s, (section) => ({
    ...section,
    questions: section.questions.map((x, i) => (i === q ? { id: x.id, ...fields } : x)),
  }));
}

export function addQuestion(
  sections: TemplateSectionInput[],
  sectionId: string,
  fields: QuestionFields,
): TemplateSectionInput[] {
  const s = findSection(sections, sectionId);
  if (sections[s]!.questions.length >= TEMPLATE_MAX_QUESTIONS_PER_SECTION) {
    throw new TemplateEditError(
      `A section holds at most ${TEMPLATE_MAX_QUESTIONS_PER_SECTION} questions.`,
    );
  }
  return withSection(sections, s, (section) => ({
    ...section,
    questions: [...section.questions, { ...fields }],
  }));
}

/** Removes a question; a section left without questions is removed with it. */
export function removeQuestion(
  sections: TemplateSectionInput[],
  questionId: string,
): TemplateSectionInput[] {
  const { s, q } = findQuestion(sections, questionId);
  const rest = sections[s]!.questions.filter((_, i) => i !== q);
  if (rest.length === 0) return sections.filter((_, i) => i !== s);
  return withSection(sections, s, (section) => ({ ...section, questions: rest }));
}

/** Moves a question one place up (-1) or down (+1) inside its section. */
export function moveQuestion(
  sections: TemplateSectionInput[],
  questionId: string,
  delta: -1 | 1,
): TemplateSectionInput[] {
  const { s, q } = findQuestion(sections, questionId);
  const target = q + delta;
  if (target < 0 || target >= sections[s]!.questions.length) return sections;
  return withSection(sections, s, (section) => ({
    ...section,
    questions: swap(section.questions, q, target),
  }));
}

/** Moves a question to the end of another section. Its own section must keep a question. */
export function moveQuestionToSection(
  sections: TemplateSectionInput[],
  questionId: string,
  targetSectionId: string,
): TemplateSectionInput[] {
  const { s, q } = findQuestion(sections, questionId);
  const t = findSection(sections, targetSectionId);
  if (t === s) return sections;
  if (sections[s]!.questions.length === 1) {
    throw new TemplateEditError(
      'A section needs at least one question. Remove the section instead.',
    );
  }
  if (sections[t]!.questions.length >= TEMPLATE_MAX_QUESTIONS_PER_SECTION) {
    throw new TemplateEditError(
      `A section holds at most ${TEMPLATE_MAX_QUESTIONS_PER_SECTION} questions.`,
    );
  }
  const question = sections[s]!.questions[q]!;
  return sections.map((section, i) => {
    if (i === s) return { ...section, questions: section.questions.filter((_, j) => j !== q) };
    if (i === t) return { ...section, questions: [...section.questions, question] };
    return section;
  });
}

export function updateSection(
  sections: TemplateSectionInput[],
  sectionId: string,
  fields: SectionFields,
): TemplateSectionInput[] {
  const s = findSection(sections, sectionId);
  return withSection(sections, s, (section) => ({ ...section, ...fields }));
}

export function moveSection(
  sections: TemplateSectionInput[],
  sectionId: string,
  delta: -1 | 1,
): TemplateSectionInput[] {
  const s = findSection(sections, sectionId);
  const target = s + delta;
  if (target < 0 || target >= sections.length) return sections;
  return swap(sections, s, target);
}

export function removeSection(
  sections: TemplateSectionInput[],
  sectionId: string,
): TemplateSectionInput[] {
  const s = findSection(sections, sectionId);
  if (sections.length === 1) {
    throw new TemplateEditError('The plan needs at least one section.');
  }
  return sections.filter((_, i) => i !== s);
}

/** Appends a section with its first question (the API needs at least one per section). */
export function addSection(
  sections: TemplateSectionInput[],
  { question, ...fields }: NewSectionFields,
): TemplateSectionInput[] {
  if (sections.length >= TEMPLATE_MAX_SECTIONS) {
    throw new TemplateEditError(`A plan holds at most ${TEMPLATE_MAX_SECTIONS} sections.`);
  }
  return [...sections, { ...fields, questions: [{ ...question }] }];
}

/** Multi-line text ↔ list, for expected signals and follow-up hints. */
export const listToLines = (items: readonly string[]) => items.join('\n');
export const linesToList = (text: string) =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');

// Rubric (F08-S10): `PATCH /templates/:id { rubric }` replaces the criteria in the order sent.

export type CriterionFields = Omit<RubricCriterionInput, 'id' | 'skillId'>;

/** The current rubric as an edit request (ids keep each criterion's skill). */
export function toRubricInput(template: Pick<Template, 'rubric'>): RubricCriterionInput[] {
  return template.rubric.map(({ id, description, level1, level3, level5, weight }) => ({
    id,
    description,
    level1,
    level3,
    level5,
    weight,
  }));
}

export function updateCriterion(
  rubric: RubricCriterionInput[],
  criterionId: string,
  fields: CriterionFields,
): RubricCriterionInput[] {
  if (!rubric.some((c) => c.id === criterionId)) {
    throw new TemplateEditError('That rubric criterion is no longer in the plan.');
  }
  return rubric.map((c) => (c.id === criterionId ? { id: c.id, ...fields } : c));
}

export function removeCriterion(
  rubric: RubricCriterionInput[],
  criterionId: string,
): RubricCriterionInput[] {
  return rubric.filter((c) => c.id !== criterionId);
}

export function addCriterion(
  rubric: RubricCriterionInput[],
  skillId: string,
  fields: CriterionFields,
): RubricCriterionInput[] {
  if (rubric.length >= TEMPLATE_MAX_RUBRIC_CRITERIA) {
    throw new TemplateEditError(`A rubric holds at most ${TEMPLATE_MAX_RUBRIC_CRITERIA} criteria.`);
  }
  return [...rubric, { skillId, ...fields }];
}

/** Job skills the rubric does not score yet (matched by name, as skill rows are re-created on edit). */
export function skillsWithoutCriterion<S extends { name: string }>(
  template: Pick<Template, 'rubric'>,
  skills: readonly S[],
): S[] {
  const scored = new Set(template.rubric.map((c) => c.skillName.trim().toLowerCase()));
  return skills.filter((s) => !scored.has(s.name.trim().toLowerCase()));
}
