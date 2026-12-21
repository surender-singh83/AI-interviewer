import { describe, expect, it } from 'vitest';

import {
  canTransitionJob,
  createJobRequestSchema,
  jobOpenBlockers,
  jobSkillsSchema,
  listJobsQuerySchema,
  updateJobRequestSchema,
} from '../jobs';

describe('job lifecycle', () => {
  it('allows the normal path and reopening', () => {
    expect(canTransitionJob('DRAFT', 'OPEN')).toBe(true);
    expect(canTransitionJob('OPEN', 'CLOSED')).toBe(true);
    expect(canTransitionJob('CLOSED', 'OPEN')).toBe(true);
    expect(canTransitionJob('CLOSED', 'ARCHIVED')).toBe(true);
    expect(canTransitionJob('ARCHIVED', 'CLOSED')).toBe(true);
  });

  it('rejects skipping steps or reopening an archived job directly', () => {
    expect(canTransitionJob('DRAFT', 'CLOSED')).toBe(false);
    expect(canTransitionJob('OPEN', 'ARCHIVED')).toBe(false);
    expect(canTransitionJob('ARCHIVED', 'OPEN')).toBe(false);
    expect(canTransitionJob('OPEN', 'OPEN')).toBe(false);
  });

  it('explains what blocks opening', () => {
    expect(jobOpenBlockers({ descriptionText: '  ', skills: [] })).toEqual([
      'Add a job description',
      'Add at least one skill',
    ]);
    expect(jobOpenBlockers({ descriptionText: 'Build APIs', skills: [{}] })).toEqual([]);
  });
});

describe('createJobRequestSchema', () => {
  it('applies defaults and turns blank optional fields into null', () => {
    const parsed = createJobRequestSchema.parse({
      title: '  Backend Engineer ',
      department: '',
      employmentType: 'FULL_TIME',
      seniority: 'SENIOR',
    });
    expect(parsed).toMatchObject({
      title: 'Backend Engineer',
      department: null,
      location: null,
      descriptionText: '',
      skills: [],
      settings: {},
    });
  });
});

describe('jobSkillsSchema', () => {
  const skill = (name: string) => ({ name, category: 'TECHNICAL', weight: 3 });

  it('rejects duplicate names regardless of case, pointing at the duplicate', () => {
    const result = jobSkillsSchema.safeParse([skill('TypeScript'), skill(' typescript ')]);
    expect(result.error?.issues[0]).toMatchObject({
      path: [1, 'name'],
      message: 'This skill is already in the list',
    });
  });

  it('enforces weight 1–5 and defaults mustHave to false', () => {
    expect(jobSkillsSchema.safeParse([{ ...skill('Go'), weight: 6 }]).success).toBe(false);
    expect(jobSkillsSchema.parse([skill('Go')])[0]?.mustHave).toBe(false);
  });
});

describe('updateJobRequestSchema', () => {
  it('requires at least one field', () => {
    expect(updateJobRequestSchema.safeParse({}).success).toBe(false);
    expect(updateJobRequestSchema.safeParse({ title: 'New title' }).success).toBe(true);
  });
});

describe('listJobsQuerySchema', () => {
  it('drops a blank search', () => {
    expect(listJobsQuerySchema.parse({ search: '  ' }).search).toBeUndefined();
  });
});
