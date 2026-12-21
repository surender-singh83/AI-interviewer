import type { ApplicationStatus, InviteState } from '@aiinterviewer/shared';

// Display labels for pipeline enums. Keys are exhaustive, so a new value fails the typecheck here.

export const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = {
  NEW: 'Not invited',
  INVITED: 'Invited',
  IN_PROGRESS: 'In progress',
  COMPLETED: 'Completed',
  EVALUATED: 'Evaluated',
  REJECTED: 'Rejected',
  ADVANCED: 'Advanced',
  EXPIRED: 'Invite expired',
};

type BadgeVariant = 'secondary' | 'success' | 'warning' | 'outline' | 'destructive' | 'default';

export const APPLICATION_STATUS_BADGE: Record<ApplicationStatus, BadgeVariant> = {
  NEW: 'outline',
  INVITED: 'secondary',
  IN_PROGRESS: 'default',
  COMPLETED: 'default',
  EVALUATED: 'success',
  REJECTED: 'destructive',
  ADVANCED: 'success',
  EXPIRED: 'warning',
};

export const INVITE_STATE_LABELS: Record<InviteState, string> = {
  ACTIVE: 'Active',
  EXPIRED: 'Expired',
  USED: 'Used',
  REVOKED: 'Revoked',
};

export function candidateName(c: { firstName: string; lastName: string }): string {
  return `${c.firstName} ${c.lastName}`;
}
