import { TEMPLATE_MAX_RUBRIC_CRITERIA, type RubricCriterion } from '@aiinterviewer/shared';
import { describe, expect, it } from 'vitest';

import { ApiError } from '../../api/errors';
import {
  addCriterion,
  removeCriterion,
  skillsWithoutCriterion,
  TemplateEditError,
  toRubricInput,
  updateCriterion,
  type CriterionFields,
} from '../edit';
import { approvalRefusal } from '../errors';
import { criterionFormSchema, criterionFormValues, newCriterionFormSchema } from '../forms';

// F08-S10 — rubric editing and the approve flow.

const fields: CriterionFields = {
  description: 'Depth',
  level1: 'weak',
  level3: 'ok',
  level5: 'strong',
  weight: 3,
};
const criterion = (id: string, skillName: string): RubricCriterion => ({
  id,
  skillId: null,
  skillName,
  ...fields,
});
const template = { rubric: [criterion('r1', 'TypeScript'), criterion('r2', 'PostgreSQL')] };
const SKILL = '0b6f1c8e-7c1a-4d5e-9f3a-2b1c0d9e8f7a';

describe('rubric edits', () => {
  it('sends existing criteria by id only, so each keeps its skill', () => {
    expect(toRubricInput(template)).toEqual([
      { id: 'r1', ...fields },
      { id: 'r2', ...fields },
    ]);
  });

  it('updates, removes and adds criteria', () => {
    const rubric = toRubricInput(template);
    expect(updateCriterion(rubric, 'r2', { ...fields, weight: 5 })[1]).toEqual({
      id: 'r2',
      ...fields,
      weight: 5,
    });
    expect(removeCriterion(rubric, 'r1').map((c) => c.id)).toEqual(['r2']);
    expect(addCriterion(rubric, SKILL, fields)[2]).toEqual({ skillId: SKILL, ...fields });
    expect(() => updateCriterion(rubric, 'gone', fields)).toThrow(TemplateEditError);
    const full = Array.from({ length: TEMPLATE_MAX_RUBRIC_CRITERIA }, (_, i) => ({
      id: `r${i}`,
      ...fields,
    }));
    expect(() => addCriterion(full, SKILL, fields)).toThrow(/at most/);
  });

  it('lists the job skills the rubric does not score (by name, ignoring case)', () => {
    const skills = [{ name: 'typescript ' }, { name: 'Communication' }];
    expect(skillsWithoutCriterion(template, skills)).toEqual([{ name: 'Communication' }]);
  });
});

describe('criterion forms', () => {
  it('reads the weight from the select and applies the shared rules', () => {
    expect(criterionFormSchema.parse(criterionFormValues(criterion('r1', 'x')))).toEqual(fields);
    const bad = criterionFormSchema.safeParse({
      ...criterionFormValues(criterion('r1', 'x')),
      level5: ' ',
    });
    expect(bad.error?.issues.map((i) => i.path.join('.'))).toEqual(['level5']);
    expect(
      newCriterionFormSchema.safeParse({
        ...criterionFormValues(criterion('r1', 'x')),
        skillId: '',
      }).error?.issues[0]?.message,
    ).toBe('Choose a skill');
  });
});

describe('approvalRefusal', () => {
  const conflict = (details: unknown) =>
    new ApiError({ status: 409, code: 'CONFLICT', message: 'No', details });

  it('reads the plan problems or the flagged question count from a 409', () => {
    expect(
      approvalRefusal(conflict({ problems: ['Must-have skill "SQL" has no section.'] })),
    ).toEqual({ problems: ['Must-have skill "SQL" has no section.'] });
    expect(approvalRefusal(conflict({ flaggedQuestions: 2 }))).toEqual({ flaggedQuestions: 2 });
  });

  it('ignores other errors', () => {
    expect(approvalRefusal(conflict(undefined))).toBeNull();
    expect(approvalRefusal(new ApiError({ status: 503, code: 'X', message: 'down' }))).toBeNull();
    expect(approvalRefusal(new Error('x'))).toBeNull();
  });
});
