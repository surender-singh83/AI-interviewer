import {
  DEFAULT_INTERVIEW_SETTINGS,
  type InterviewDifficulty,
  type Seniority,
  type SkillCategory,
} from '@aiinterviewer/shared';

import type { InterviewPlanInput, InterviewPlanOutput } from '../llm/prompts/interview-plan/v1';

// Pure helpers for template generation (F08-S3): job → prompt input, the business rules a plan
// must meet, and plan → rows to store. No I/O, so every rule is unit-tested in isolation.

export interface JobForPlan {
  title: string;
  seniority: Seniority;
  descriptionText: string;
  skills: {
    id: string;
    name: string;
    category: SkillCategory;
    weight: number;
    mustHave: boolean;
    position: number;
  }[];
  settings: {
    durationMinutes: number;
    maxQuestions: number;
    difficulty: InterviewDifficulty;
    language: string;
    allowFollowUps: boolean;
  } | null;
}

export type PlanSkill = JobForPlan['skills'][number] & { key: string };

/** Skills keyed S1, S2, … in display order. The model refers to skills only by these keys. */
export function keySkills(job: Pick<JobForPlan, 'skills'>): PlanSkill[] {
  return [...job.skills]
    .sort((a, b) => a.position - b.position)
    .map((skill, index) => ({ ...skill, key: `S${index + 1}` }));
}

export function buildPlanInput(job: JobForPlan, skills: PlanSkill[]): InterviewPlanInput {
  const settings = job.settings ?? DEFAULT_INTERVIEW_SETTINGS;
  return {
    title: job.title,
    seniority: job.seniority,
    descriptionText: job.descriptionText,
    skills: skills.map(({ key, name, category, weight, mustHave }) => ({
      key,
      name,
      category,
      weight,
      mustHave,
    })),
    settings: {
      durationMinutes: settings.durationMinutes,
      maxQuestions: settings.maxQuestions,
      difficulty: settings.difficulty,
      // Stored as plain text; the prompt's input schema rejects unsupported languages.
      language: settings.language as InterviewPlanInput['settings']['language'],
      allowFollowUps: settings.allowFollowUps,
    },
  };
}

/**
 * Rules that depend on the job, checked on top of the prompt's output schema. Problems are short
 * sentences addressed to the model: LlmService sends them back for one repair attempt.
 */
export function checkPlan(plan: InterviewPlanOutput, input: InterviewPlanInput): string[] {
  const problems: string[] = [];
  const known = new Map(input.skills.map((s) => [s.key, s]));
  const { durationMinutes, maxQuestions, allowFollowUps } = input.settings;

  plan.sections.forEach((section, i) => {
    if (section.skillKey !== null && !known.has(section.skillKey)) {
      problems.push(`sections.${i}.skillKey: ${section.skillKey} is not one of the job's skills.`);
    }
  });
  plan.rubric.forEach((criterion, i) => {
    if (!known.has(criterion.skillKey)) {
      problems.push(`rubric.${i}.skillKey: ${criterion.skillKey} is not one of the job's skills.`);
    }
  });

  const minutes = plan.sections.reduce((n, s) => n + s.timeBudgetMinutes, 0);
  if (minutes > durationMinutes) {
    problems.push(
      `Section time budgets add up to ${minutes} minutes; the interview lasts ${durationMinutes}.`,
    );
  }

  const questions = plan.sections.reduce((n, s) => n + s.questions.length, 0);
  if (questions > maxQuestions) {
    problems.push(`The plan has ${questions} questions; the maximum is ${maxQuestions}.`);
  }

  const covered = new Set(plan.sections.map((s) => s.skillKey).filter((k) => k !== null));
  for (const skill of input.skills) {
    if (skill.mustHave && !covered.has(skill.key)) {
      problems.push(`Must-have skill ${skill.key} (${skill.name}) has no section.`);
    }
  }

  const rubricKeys = new Set(plan.rubric.map((c) => c.skillKey));
  for (const key of covered) {
    if (known.has(key) && !rubricKeys.has(key)) {
      problems.push(`Skill ${key} has a section but no rubric criterion.`);
    }
  }

  if (
    !allowFollowUps &&
    plan.sections.some((s) => s.questions.some((q) => q.followUpHints.length))
  ) {
    problems.push('Follow-ups are disabled for this job; leave followUpHints empty.');
  }

  return problems;
}

/** Sections, questions and rubric rows for a checked plan, with skill snapshots from the job. */
export function toTemplateContent(plan: InterviewPlanOutput, skills: PlanSkill[]) {
  const byKey = new Map(skills.map((s) => [s.key, s]));
  const covered = new Set(plan.sections.map((s) => s.skillKey));
  return {
    sections: plan.sections.map((section, order) => {
      const skill = section.skillKey === null ? undefined : byKey.get(section.skillKey);
      return {
        order,
        skillId: skill?.id ?? null,
        skillName: skill?.name ?? null,
        title: section.title,
        timeBudgetMinutes: section.timeBudgetMinutes,
        questions: section.questions.map((q, qOrder) => ({
          order: qOrder,
          text: q.text,
          intent: q.intent,
          difficulty: q.difficulty,
          expectedSignals: q.expectedSignals,
          followUpHints: q.followUpHints,
        })),
      };
    }),
    // Criteria for skills the plan does not ask about would never be scored; leave them out.
    rubric: plan.rubric
      .filter((c) => covered.has(c.skillKey))
      .map((c) => {
        const skill = byKey.get(c.skillKey)!;
        return {
          skillId: skill.id,
          skillName: skill.name,
          // Weight comes from the job, never from the model (scores are computed in code).
          weight: skill.weight,
          description: c.description,
          level1: c.level1,
          level3: c.level3,
          level5: c.level5,
        };
      }),
  };
}

export type TemplateContent = ReturnType<typeof toTemplateContent>;
