import type { InterviewInvite, InviteState } from '@aiinterviewer/shared';

export interface InviteRow {
  id: string;
  expiresAt: Date;
  sentAt: Date | null;
  openedAt: Date | null;
  usedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}

/** Revoked beats used beats expired: whatever ended the link first is what the UI shows. */
export function inviteState(
  invite: Pick<InviteRow, 'expiresAt' | 'usedAt' | 'revokedAt'>,
  now: Date,
): InviteState {
  if (invite.revokedAt) return 'REVOKED';
  if (invite.usedAt) return 'USED';
  if (invite.expiresAt.getTime() <= now.getTime()) return 'EXPIRED';
  return 'ACTIVE';
}

const iso = (d: Date | null) => d?.toISOString() ?? null;

export function toInterviewInvite(invite: InviteRow, now: Date): InterviewInvite {
  return {
    id: invite.id,
    state: inviteState(invite, now),
    sentAt: iso(invite.sentAt),
    expiresAt: invite.expiresAt.toISOString(),
    openedAt: iso(invite.openedAt),
    usedAt: iso(invite.usedAt),
    revokedAt: iso(invite.revokedAt),
    createdAt: invite.createdAt.toISOString(),
  };
}

/** Fields selected wherever invites are mapped (never the token hash). */
export const inviteSelect = {
  id: true,
  expiresAt: true,
  sentAt: true,
  openedAt: true,
  usedAt: true,
  revokedAt: true,
  createdAt: true,
} as const;
