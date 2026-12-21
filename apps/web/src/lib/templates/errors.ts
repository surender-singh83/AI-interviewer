import { z } from 'zod';

import { isApiError } from '@/lib/api/errors';
import { getValidationIssues } from '@/lib/api/form-errors';

import { TemplateEditError } from './edit';

/**
 * A recruiter-facing message for a failed edit (F08-S9). The forms already check the shared
 * rules, so a 400 here means the plan changed underneath (e.g. a removed question): its issues
 * are listed as they are. Conflicts (409) and an unavailable review (503) carry their own message.
 */
export function editErrorMessage(error: unknown): string {
  const issues = getValidationIssues(error);
  if (issues.length > 0) {
    const messages = [...new Set(issues.map((i) => i.message))];
    return `The plan could not be saved: ${messages.join('; ')}`;
  }
  if (error instanceof TemplateEditError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'Something went wrong. Try again.';
}

const approvalDetailsSchema = z.object({
  problems: z.array(z.string()).optional(),
  flaggedQuestions: z.number().int().optional(),
});

/** Why `POST /templates/:id/approve` refused (F08-S10), or null for any other error. */
export function approvalRefusal(
  error: unknown,
): { problems: string[] } | { flaggedQuestions: number } | null {
  if (!isApiError(error) || error.status !== 409) return null;
  const details = approvalDetailsSchema.safeParse(error.details);
  if (!details.success) return null;
  if (details.data.problems?.length) return { problems: details.data.problems };
  if (details.data.flaggedQuestions) return { flaggedQuestions: details.data.flaggedQuestions };
  return null;
}
