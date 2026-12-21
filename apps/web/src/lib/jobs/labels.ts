import type {
  EmploymentType,
  InterviewDifficulty,
  JobStatus,
  Seniority,
  SkillCategory,
} from '@aiinterviewer/shared';

// Display labels for job enums. Keys are exhaustive, so a new enum value fails the typecheck here.

export const JOB_STATUS_LABELS: Record<JobStatus, string> = {
  DRAFT: 'Draft',
  OPEN: 'Open',
  CLOSED: 'Closed',
  ARCHIVED: 'Archived',
};

export const JOB_STATUS_BADGE: Record<JobStatus, 'secondary' | 'success' | 'warning' | 'outline'> =
  {
    DRAFT: 'secondary',
    OPEN: 'success',
    CLOSED: 'warning',
    ARCHIVED: 'outline',
  };

export const SENIORITY_LABELS: Record<Seniority, string> = {
  JUNIOR: 'Junior',
  MID: 'Mid-level',
  SENIOR: 'Senior',
  LEAD: 'Lead',
};

export const EMPLOYMENT_TYPE_LABELS: Record<EmploymentType, string> = {
  FULL_TIME: 'Full-time',
  PART_TIME: 'Part-time',
  CONTRACT: 'Contract',
  INTERNSHIP: 'Internship',
};

export const SKILL_CATEGORY_LABELS: Record<SkillCategory, string> = {
  TECHNICAL: 'Technical',
  BEHAVIORAL: 'Behavioural',
  DOMAIN: 'Domain',
};

export const DIFFICULTY_LABELS: Record<InterviewDifficulty, string> = {
  EASY: 'Easy',
  MEDIUM: 'Medium',
  HARD: 'Hard',
};

export const LANGUAGE_LABELS: Record<string, string> = {
  en: 'English',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  hi: 'Hindi',
};

export const SKILL_WEIGHT_LABELS: Record<number, string> = {
  1: '1 · Nice to have',
  2: '2 · Useful',
  3: '3 · Important',
  4: '4 · Very important',
  5: '5 · Critical',
};

/** Button label for moving a job from `from` to `to`. */
export function statusActionLabel(from: JobStatus, to: JobStatus): string {
  if (to === 'OPEN') return from === 'CLOSED' ? 'Reopen' : 'Open job';
  if (to === 'CLOSED') return from === 'ARCHIVED' ? 'Unarchive' : 'Close job';
  return from === 'DRAFT' ? 'Discard draft' : 'Archive';
}

/** `{ value, label }` options for <SelectField>, in enum order. */
export function toOptions<T extends string>(labels: Record<T, string>, order: readonly T[]) {
  return order.map((value) => ({ value, label: labels[value] }));
}
