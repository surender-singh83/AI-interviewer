import type { AuditAction, AuditLogEntry, AuditResourceType } from '@aiinterviewer/shared';

export const AUDIT_ACTION_LABELS: Record<AuditAction, string> = {
  CANDIDATE_VIEWED: 'Viewed candidate',
  CANDIDATE_UPDATED: 'Edited candidate',
  CANDIDATE_ERASED: 'Erased candidate',
  CANDIDATE_EXPORTED: 'Exported candidate data',
  CANDIDATE_PURGED: 'Erased after retention period',
  RESUME_UPLOADED: 'Uploaded resume',
  RESUME_DOWNLOADED: 'Downloaded resume',
  APPLICATION_STATUS_CHANGED: 'Changed pipeline status',
  INVITE_SENT: 'Sent interview invite',
  EVALUATION_VIEWED: 'Viewed evaluation',
  EVALUATION_RERUN: 'Re-ran evaluation',
  SCORE_OVERRIDDEN: 'Changed a score',
  REPORT_VIEWED: 'Viewed report',
  REPORT_EXPORTED: 'Downloaded report PDF',
  DECISION_RECORDED: 'Recorded decision',
  NOTE_ADDED: 'Added note',
  USER_UPDATED: 'Changed team member',
  ORG_SETTINGS_UPDATED: 'Changed data settings',
  LOGIN_SUCCEEDED: 'Signed in',
  LOGIN_FAILED: 'Failed sign-in attempt',
  LOGOUT: 'Signed out',
  PASSWORD_RESET: 'Reset password',
};

export const AUDIT_RESOURCE_LABELS: Record<AuditResourceType, string> = {
  CANDIDATE: 'Candidate',
  APPLICATION: 'Application',
  SKILL_SCORE: 'Skill score',
  USER: 'Team member',
  ORGANIZATION: 'Organisation',
};

/** Who did it, in words. */
export function auditActor(
  entry: Pick<AuditLogEntry, 'actorType' | 'actorName' | 'actorId'>,
): string {
  if (entry.actorType === 'SYSTEM') return 'System';
  if (entry.actorType === 'CANDIDATE') return 'Candidate';
  return entry.actorName ?? 'Former team member';
}

/** Where the resource lives in the app, if it has a page. */
export function auditResourceHref(
  entry: Pick<AuditLogEntry, 'resourceType' | 'resourceId'>,
): string | null {
  if (!entry.resourceId) return null;
  if (entry.resourceType === 'APPLICATION') return `/applications/${entry.resourceId}`;
  // Candidates have no page of their own (they open in a drawer on the Candidates list).
  return null;
}

/** Metadata as short "key: value" text (values are enums and numbers by design). */
export function auditDetails(metadata: Record<string, unknown>): string {
  return Object.entries(metadata)
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([k, v]) => `${k}: ${String(v)}`)
    .join(' · ');
}

/** `yyyy-mm-dd` from a date input → ISO range edges (start of day / end of day, local time). */
export function dayStart(value: string): string | undefined {
  return value ? new Date(`${value}T00:00:00`).toISOString() : undefined;
}
export function dayEnd(value: string): string | undefined {
  return value ? new Date(`${value}T23:59:59.999`).toISOString() : undefined;
}

export function formatRate(rate: number | null): string {
  return rate === null ? '–' : `${Math.round(rate * 100)}%`;
}
