import { describe, expect, it } from 'vitest';

import {
  interviewPlanInput,
  interviewPlanOutput,
} from '../../llm/__tests__/fixtures/interview-plan';
import type { InterviewPlanOutput } from '../../llm/prompts/interview-plan/v1';
import {
  buildPlanInput,
  checkPlan,
  keySkills,
  toTemplateContent,
  type JobForPlan,
} from '../templates.plan';

// F08-S3 — pure generation helpers: prompt input, business rules, stored rows.

const skill = (
  position: number,
  name: string,
  extra: Partial<JobForPlan['skills'][number]> = {},
) => ({
  id: `00000000-0000-4000-8000-00000000000${position}`,
  name,
  category: 'TECHNICAL' as const,
  weight: 3,
  mustHave: false,
  position,
  ...extra,
});

const job: JobForPlan = {
  title: 'Senior Backend Engineer',
  seniority: 'SENIOR',
  descriptionText: interviewPlanInput.descriptionText,
  // Deliberately out of order: keys follow display position, not array order.
  skills: [
    skill(2, 'PostgreSQL', { weight: 4, mustHave: true }),
    skill(1, 'TypeScript', { weight: 5, mustHave: true }),
    skill(4, 'Communication', { category: 'BEHAVIORAL' }),
    skill(3, 'System design', { weight: 4 }),
  ],
  settings: {
    durationMinutes: 30,
    maxQuestions: 8,
    difficulty: 'MEDIUM',
    language: 'en',
    allowFollowUps: true,
  },
};

const clone = (): InterviewPlanOutput => structuredClone(interviewPlanOutput);

describe('keySkills / buildPlanInput', () => {
  it('keys skills S1… in display order and builds the prompt input', () => {
    const skills = keySkills(job);
    expect(skills.map((s) => [s.key, s.name])).toEqual([
      ['S1', 'TypeScript'],
      ['S2', 'PostgreSQL'],
      ['S3', 'System design'],
      ['S4', 'Communication'],
    ]);
    expect(buildPlanInput(job, skills)).toEqual(interviewPlanInput);
  });

  it('falls back to the default interview settings', () => {
    const input = buildPlanInput({ ...job, settings: null }, keySkills(job));
    expect(input.settings).toEqual({
      durationMinutes: 30,
      maxQuestions: 8,
      difficulty: 'MEDIUM',
      language: 'en',
      allowFollowUps: true,
    });
  });
});

describe('checkPlan', () => {
  it('accepts the well-formed fixture', () => {
    expect(checkPlan(interviewPlanOutput, interviewPlanInput)).toEqual([]);
  });

  it('rejects unknown skill keys in sections and rubric', () => {
    const plan = clone();
    plan.sections[1]!.skillKey = 'S9';
    plan.rubric[0]!.skillKey = 'S7';
    expect(checkPlan(plan, interviewPlanInput)).toEqual(
      expect.arrayContaining([
        "sections.1.skillKey: S9 is not one of the job's skills.",
        "rubric.0.skillKey: S7 is not one of the job's skills.",
      ]),
    );
  });

  it('rejects plans longer than the interview, and accepts exactly the duration', () => {
    const plan = clone();
    plan.sections[0]!.timeBudgetMinutes += 1;
    expect(checkPlan(plan, interviewPlanInput)).toEqual([
      'Section time budgets add up to 31 minutes; the interview lasts 30.',
    ]);
  });

  it('rejects more questions than the maximum', () => {
    const plan = clone();
    plan.sections[3]!.questions.push(plan.sections[3]!.questions[0]!);
    plan.sections[4]!.questions.push(plan.sections[4]!.questions[0]!);
    expect(checkPlan(plan, interviewPlanInput)).toEqual([
      'The plan has 9 questions; the maximum is 8.',
    ]);
  });

  it('requires a section for every must-have skill', () => {
    const plan = clone();
    plan.sections.splice(2, 1); // drop PostgreSQL (S2, must-have)
    expect(checkPlan(plan, interviewPlanInput)).toEqual([
      'Must-have skill S2 (PostgreSQL) has no section.',
    ]);
  });

  it('allows leaving out an optional skill entirely', () => {
    const plan = clone();
    plan.sections.splice(4, 1);
    plan.rubric = plan.rubric.filter((c) => c.skillKey !== 'S4');
    expect(checkPlan(plan, interviewPlanInput)).toEqual([]);
  });

  it('requires a rubric criterion for every covered skill', () => {
    const plan = clone();
    plan.rubric = plan.rubric.filter((c) => c.skillKey !== 'S3');
    expect(checkPlan(plan, interviewPlanInput)).toEqual([
      'Skill S3 has a section but no rubric criterion.',
    ]);
  });

  it('rejects follow-up hints when follow-ups are disabled', () => {
    const input = {
      ...interviewPlanInput,
      settings: { ...interviewPlanInput.settings, allowFollowUps: false },
    };
    expect(checkPlan(interviewPlanOutput, input)).toEqual([
      'Follow-ups are disabled for this job; leave followUpHints empty.',
    ]);
    const plan = clone();
    plan.sections.forEach((s) => s.questions.forEach((q) => (q.followUpHints = [])));
    expect(checkPlan(plan, input)).toEqual([]);
  });
});

describe('toTemplateContent', () => {
  it('maps keys back to skill ids, snapshots names and copies weights from the job', () => {
    const content = toTemplateContent(interviewPlanOutput, keySkills(job));

    expect(content.sections.map((s) => [s.order, s.skillName, s.timeBudgetMinutes])).toEqual([
      [0, null, 3],
      [1, 'TypeScript', 9],
      [2, 'PostgreSQL', 7],
      [3, 'System design', 7],
      [4, 'Communication', 4],
    ]);
    expect(content.sections[0]!.skillId).toBeNull();
    expect(content.sections[1]!.skillId).toBe(skill(1, 'TypeScript').id);
    expect(content.sections[1]!.questions.map((q) => q.order)).toEqual([0, 1]);
    expect(content.rubric.map((c) => [c.skillName, c.weight])).toEqual([
      ['TypeScript', 5],
      ['PostgreSQL', 4],
      ['System design', 4],
      ['Communication', 3],
    ]);
  });

  it('drops rubric criteria for skills the plan never asks about', () => {
    const plan = clone();
    plan.sections.splice(4, 1);
    const content = toTemplateContent(plan, keySkills(job));
    expect(content.rubric.map((c) => c.skillName)).not.toContain('Communication');
  });
});
