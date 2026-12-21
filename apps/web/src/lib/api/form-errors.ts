import { ERROR_CODES, validationIssueSchema, type ValidationIssue } from '@aiinterviewer/shared';
import { z } from 'zod';

import { isApiError } from './errors';

const issuesSchema = z.array(validationIssueSchema);

/** The `details` of a VALIDATION_ERROR, or `[]` for any other error. */
export function getValidationIssues(error: unknown): ValidationIssue[] {
  if (!isApiError(error) || error.code !== ERROR_CODES.VALIDATION_ERROR) return [];
  const parsed = issuesSchema.safeParse(error.details);
  return parsed.success ? parsed.data : [];
}

type SetError = (name: never, error: { type: string; message: string }) => void;

/**
 * Pushes server-side body validation errors onto form fields (structurally typed so this
 * module stays free of react-hook-form). Returns true if at least one field was set.
 */
export function applyServerFieldErrors(error: unknown, setError: SetError): boolean {
  const issues = getValidationIssues(error).filter((i) => i.location === 'body' && i.path);
  for (const issue of issues) {
    setError(issue.path as never, { type: 'server', message: issue.message });
  }
  return issues.length > 0;
}

/**
 * Standard handling for a failed form submission: field errors go on their fields, anything else
 * becomes the form-level (`root`) error shown by <FormAlert>.
 */
export function applyFormError(error: unknown, setError: SetError): void {
  if (applyServerFieldErrors(error, setError)) return;
  const message =
    error instanceof Error && error.message ? error.message : 'Something went wrong. Try again.';
  setError('root' as never, { type: 'server', message });
}
