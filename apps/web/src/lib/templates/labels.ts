import type {
  ProtectedCharacteristic,
  Template,
  TemplateErrorCode,
  TemplateListItem,
  TemplateStatus,
} from '@aiinterviewer/shared';

// Display labels and small pure helpers for interview templates (F08). Keys are exhaustive, so a
// new enum value fails the typecheck here.

export const TEMPLATE_STATUS_LABELS: Record<TemplateStatus, string> = {
  GENERATING: 'Generating',
  FAILED: 'Failed',
  DRAFT: 'Draft',
  APPROVED: 'Approved',
  SUPERSEDED: 'Superseded',
};

export const TEMPLATE_STATUS_BADGE: Record<
  TemplateStatus,
  'secondary' | 'success' | 'warning' | 'outline' | 'destructive'
> = {
  GENERATING: 'secondary',
  FAILED: 'destructive',
  DRAFT: 'warning',
  APPROVED: 'success',
  SUPERSEDED: 'outline',
};

/** What went wrong, and what the recruiter can do about it. */
export const TEMPLATE_ERROR_MESSAGES: Record<TemplateErrorCode, string> = {
  AI_UNUSABLE_ANSWER:
    'The AI could not produce a plan that fits this job. Try again, or adjust the skills or interview settings.',
  AI_UNAVAILABLE: 'The AI service is unavailable right now. Try again in a few minutes.',
  AI_BUDGET_EXCEEDED:
    "Your organisation has used this month's AI budget. Contact an admin to raise it.",
  AI_REFUSED: 'The AI declined to write a plan for this job. Review the job description.',
  JOB_NOT_READY: 'The job changed while the plan was queued (archived or no skills left).',
  INTERNAL: 'Something went wrong while generating the plan. Try again.',
};

export const PROTECTED_CHARACTERISTIC_LABELS: Record<ProtectedCharacteristic, string> = {
  AGE: 'Age',
  GENDER: 'Gender',
  SEXUAL_ORIENTATION: 'Sexual orientation',
  RELIGION: 'Religion',
  ETHNICITY: 'Ethnicity',
  NATIONALITY: 'Nationality',
  MARITAL_FAMILY_STATUS: 'Marital / family status',
  PREGNANCY: 'Pregnancy',
  HEALTH_DISABILITY: 'Health / disability',
  POLITICAL_VIEWS: 'Political views',
  OTHER: 'Possible bias',
};

/** "v3 · Draft" for the version picker. */
export function versionLabel(t: Pick<TemplateListItem, 'version' | 'status'>): string {
  return `v${t.version} · ${TEMPLATE_STATUS_LABELS[t.status]}`;
}

/**
 * Version shown when the tab opens: one being generated (to show progress), else the newest
 * draft, else the approved one, else the newest. The list comes newest first.
 */
export function defaultVersionId(versions: TemplateListItem[]): string | undefined {
  const pick = (status: TemplateStatus) => versions.find((v) => v.status === status)?.id;
  return pick('GENERATING') ?? pick('DRAFT') ?? pick('APPROVED') ?? versions[0]?.id;
}

export interface TemplateTotals {
  minutes: number;
  questions: number;
  flaggedQuestions: number;
}

export function templateTotals(t: Pick<Template, 'sections'>): TemplateTotals {
  const questions = t.sections.flatMap((s) => s.questions);
  return {
    minutes: t.sections.reduce((n, s) => n + s.timeBudgetMinutes, 0),
    questions: questions.length,
    flaggedQuestions: questions.filter((q) => q.complianceFlags.length > 0).length,
  };
}

/** Why the recruiter cannot generate a plan right now, or null when they can. */
export function generateBlocker(job: { status: string; skills: unknown[] }): string | null {
  if (job.status === 'ARCHIVED') return 'Archived jobs are read-only.';
  if (job.skills.length === 0) return 'Add at least one skill first; the plan is built from them.';
  return null;
}
