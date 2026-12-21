import type {
  ComplianceFlag,
  InterviewDifficulty,
  RubricCriterionInput,
  TemplateQuestionInput,
  UpdateTemplateRequest,
  ValidationIssue,
} from '@aiinterviewer/shared';

import { ValidationError } from '../../lib/errors';

// Pure rules for editing and approving templates (F08-S6/S7). No I/O, so every rule is unit-tested
// in isolation; the service loads rows, calls these and stores the result.

/** A question as stored (id present when it already exists). */
export interface StoredQuestion {
  id?: string;
  order: number;
  text: string;
  intent: string;
  difficulty: InterviewDifficulty;
  expectedSignals: string[];
  followUpHints: string[];
  isAiGenerated: boolean;
  editedByUser: boolean;
  complianceFlags: ComplianceFlag[];
}

export interface StoredSection {
  id?: string;
  order: number;
  skillId: string | null;
  skillName: string | null;
  title: string;
  timeBudgetMinutes: number;
  questions: StoredQuestion[];
}

export interface StoredCriterion {
  id?: string;
  skillId: string | null;
  skillName: string;
  description: string;
  level1: string;
  level3: string;
  level5: string;
  weight: number;
}

/** The parts of a stored template the rules read. */
export interface CurrentTemplate {
  sections: (Omit<StoredSection, 'questions' | 'id'> & {
    id: string;
    questions: (Omit<StoredQuestion, 'id' | 'complianceFlags'> & {
      id: string;
      complianceFlags: unknown;
    })[];
  })[];
  rubric: (StoredCriterion & { id: string })[];
}

export interface JobSkillRef {
  id: string;
  name: string;
  mustHave: boolean;
}

export interface EditResult {
  /** New sections in order; undefined when the request did not touch them. */
  sections?: StoredSection[];
  rubric?: StoredCriterion[];
  /** Changed or new questions (objects inside `sections`): their flags must be re-checked. */
  needsReview: StoredQuestion[];
}

const issue = (path: string, message: string): ValidationIssue => ({
  location: 'body',
  path,
  message,
  code: 'custom',
});

/** Stored JSON → flags (rows written by this code always hold a valid array). */
export function storedFlags(value: unknown): ComplianceFlag[] {
  return Array.isArray(value) ? (value as ComplianceFlag[]) : [];
}

const sameList = (a: string[], b: string[]) =>
  a.length === b.length && a.every((value, i) => value === b[i]);

/** Text the compliance check reads changed (difficulty alone does not need a new review). */
function wordingChanged(
  before: Pick<StoredQuestion, 'text' | 'intent' | 'expectedSignals' | 'followUpHints'>,
  after: TemplateQuestionInput,
) {
  return (
    before.text !== after.text ||
    before.intent !== after.intent ||
    !sameList(before.expectedSignals, after.expectedSignals) ||
    !sameList(before.followUpHints, after.followUpHints)
  );
}

function mergeQuestion(
  input: TemplateQuestionInput,
  order: number,
  existing: CurrentTemplate['sections'][number]['questions'][number] | undefined,
): { question: StoredQuestion; review: boolean } {
  const fields = {
    order,
    text: input.text,
    intent: input.intent,
    difficulty: input.difficulty,
    expectedSignals: input.expectedSignals,
    followUpHints: input.followUpHints,
  };
  if (!existing) {
    return {
      question: { ...fields, isAiGenerated: false, editedByUser: true, complianceFlags: [] },
      review: true,
    };
  }
  const reworded = wordingChanged(existing, input);
  const changed = reworded || existing.difficulty !== input.difficulty;
  return {
    question: {
      ...fields,
      id: existing.id,
      isAiGenerated: existing.isAiGenerated,
      editedByUser: existing.editedByUser || changed,
      complianceFlags: reworded ? [] : storedFlags(existing.complianceFlags),
    },
    review: reworded,
  };
}

/**
 * Applies an edit request to the current template. Existing sections, questions and criteria are
 * referenced by id (a question may move between sections); unknown ids or skills → 400.
 */
export function applyEdit(
  current: CurrentTemplate,
  input: UpdateTemplateRequest,
  jobSkills: JobSkillRef[],
): EditResult {
  const issues: ValidationIssue[] = [];
  const skills = new Map(jobSkills.map((s) => [s.id, s]));
  const needsReview: StoredQuestion[] = [];
  const result: EditResult = { needsReview };

  if (input.sections) {
    const sectionsById = new Map(current.sections.map((s) => [s.id, s]));
    const questionsById = new Map(
      current.sections.flatMap((s) => s.questions).map((q) => [q.id, q]),
    );

    result.sections = input.sections.map((section, order) => {
      const path = `sections.${order}`;
      const existing = section.id ? sectionsById.get(section.id) : undefined;
      if (section.id && !existing) issues.push(issue(`${path}.id`, 'Not part of this template'));

      let skillId = existing?.skillId ?? null;
      let skillName = existing?.skillName ?? null;
      if (section.skillId === null) {
        skillId = null;
        skillName = null;
      } else if (section.skillId !== undefined) {
        const skill = skills.get(section.skillId);
        if (!skill) issues.push(issue(`${path}.skillId`, 'Not one of the job’s skills'));
        skillId = skill?.id ?? null;
        skillName = skill?.name ?? null;
      }

      const questions = section.questions.map((q, qOrder) => {
        const found = q.id ? questionsById.get(q.id) : undefined;
        if (q.id && !found) {
          issues.push(issue(`${path}.questions.${qOrder}.id`, 'Not part of this template'));
        }
        const { question, review } = mergeQuestion(q, qOrder, found);
        if (review) needsReview.push(question);
        return question;
      });

      return {
        ...(existing ? { id: existing.id } : {}),
        order,
        skillId,
        skillName,
        title: section.title,
        timeBudgetMinutes: section.timeBudgetMinutes,
        questions,
      };
    });
  }

  if (input.rubric) {
    const criteriaById = new Map(current.rubric.map((c) => [c.id, c]));
    const seenSkills = new Map<string, number>();
    result.rubric = input.rubric.map((c: RubricCriterionInput, index) => {
      const path = `rubric.${index}`;
      const existing = c.id ? criteriaById.get(c.id) : undefined;
      if (c.id && !existing) issues.push(issue(`${path}.id`, 'Not part of this template'));

      let skillId = existing?.skillId ?? null;
      let skillName = existing?.skillName ?? '';
      if (c.skillId !== undefined) {
        const skill = skills.get(c.skillId);
        if (!skill) issues.push(issue(`${path}.skillId`, 'Not one of the job’s skills'));
        skillId = skill?.id ?? null;
        skillName = skill?.name ?? skillName;
      }

      const key = skillName.trim().toLowerCase();
      if (key && seenSkills.has(key)) {
        issues.push(issue(`${path}.skillId`, `${skillName} already has a criterion`));
      }
      seenSkills.set(key, index);

      return {
        ...(existing ? { id: existing.id } : {}),
        skillId,
        skillName,
        description: c.description,
        level1: c.level1,
        level3: c.level3,
        level5: c.level5,
        weight: c.weight,
      };
    });
  }

  if (issues.length) throw new ValidationError(issues, 'The template edit is not valid');
  return result;
}

export interface ApprovalSettings {
  durationMinutes: number;
  maxQuestions: number;
  allowFollowUps: boolean;
}

/**
 * Why a draft cannot be approved yet (recruiter-facing sentences), or an empty list. The live
 * interview (F09) and scoring (F10) rely on every one of these.
 */
export function approvalProblems(
  template: Pick<CurrentTemplate, 'sections' | 'rubric'>,
  settings: ApprovalSettings,
  jobSkills: JobSkillRef[],
): string[] {
  const problems: string[] = [];
  const { sections, rubric } = template;
  const norm = (name: string) => name.trim().toLowerCase();

  if (sections.length === 0) problems.push('The plan has no sections.');
  for (const section of sections) {
    if (section.questions.length === 0)
      problems.push(`Section "${section.title}" has no questions.`);
  }

  const minutes = sections.reduce((n, s) => n + s.timeBudgetMinutes, 0);
  if (minutes > settings.durationMinutes) {
    problems.push(
      `Section times add up to ${minutes} minutes; the interview lasts ${settings.durationMinutes}.`,
    );
  }

  const questions = sections.reduce((n, s) => n + s.questions.length, 0);
  if (questions > settings.maxQuestions) {
    problems.push(`The plan has ${questions} questions; the job allows ${settings.maxQuestions}.`);
  }

  if (
    !settings.allowFollowUps &&
    sections.some((s) => s.questions.some((q) => q.followUpHints.length))
  ) {
    problems.push('Follow-ups are turned off for this job; remove the follow-up hints.');
  }

  const criteria = new Set(rubric.map((c) => norm(c.skillName)));
  const assessed = new Set<string>();
  for (const section of sections) {
    if (section.skillName === null) continue;
    assessed.add(norm(section.skillName));
    if (!criteria.has(norm(section.skillName))) {
      problems.push(`Skill "${section.skillName}" has questions but no rubric criterion.`);
    }
  }

  for (const skill of jobSkills) {
    if (skill.mustHave && !assessed.has(norm(skill.name))) {
      problems.push(`Must-have skill "${skill.name}" has no section.`);
    }
  }

  return [...new Set(problems)];
}

/** Number of questions with at least one compliance flag. */
export function flaggedQuestionCount(template: Pick<CurrentTemplate, 'sections'>): number {
  return template.sections
    .flatMap((s) => s.questions)
    .filter((q) => storedFlags(q.complianceFlags).length > 0).length;
}
