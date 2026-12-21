import type { Prisma } from '../../generated/prisma/client';
import type { PrismaClient } from '../../lib/prisma';

const inviteContextSelect = {
  id: true,
  applicationId: true,
  expiresAt: true,
  openedAt: true,
  usedAt: true,
  revokedAt: true,
  application: {
    select: {
      id: true,
      orgId: true,
      jobId: true,
      status: true,
      candidate: { select: { firstName: true } },
      job: {
        select: {
          title: true,
          status: true,
          org: { select: { name: true } },
          settings: { select: { durationMinutes: true, maxQuestions: true, language: true } },
        },
      },
    },
  },
} as const satisfies Prisma.InterviewInviteSelect;

/**
 * Candidate-facing lookups. These are deliberately not tenant-scoped by a caller's org: the
 * candidate has no org session, and the invite token (or the session derived from it) is the
 * credential. Each lookup is by token hash or by the ids inside a signed session token.
 */
export function createCandidateAccessRepository(prisma: PrismaClient) {
  return {
    findInviteByHash(tokenHash: string) {
      return prisma.interviewInvite.findUnique({
        where: { tokenHash },
        select: inviteContextSelect,
      });
    },

    /** The session's invite, only while it has not been revoked (resend/revoke ends sessions). */
    findSessionInvite(inviteId: string, applicationId: string) {
      return prisma.interviewInvite.findFirst({
        where: { id: inviteId, applicationId, revokedAt: null },
        select: inviteContextSelect,
      });
    },

    async markOpened(inviteId: string, now: Date) {
      await prisma.interviewInvite.updateMany({
        where: { id: inviteId, openedAt: null },
        data: { openedAt: now },
      });
    },

    /** Marks an expired-but-unused invite's application EXPIRED. */
    async expireApplication(applicationId: string) {
      await prisma.application.updateMany({
        where: { id: applicationId, status: 'INVITED' },
        data: { status: 'EXPIRED' },
      });
    },

    /**
     * Uses the invite and records consent atomically. Returns false if the invite is no longer
     * usable (used, revoked or expired in the meantime), so a token is accepted exactly once.
     */
    async recordConsent(
      invite: { id: string; applicationId: string },
      consent: { consentVersion: string; ip: string | null; userAgent: string | null },
      now: Date,
    ) {
      return prisma.$transaction(async (tx) => {
        const { count } = await tx.interviewInvite.updateMany({
          where: { id: invite.id, usedAt: null, revokedAt: null, expiresAt: { gt: now } },
          data: { usedAt: now },
        });
        if (count === 0) return false;
        await tx.consentRecord.create({
          data: {
            applicationId: invite.applicationId,
            inviteId: invite.id,
            ...consent,
            acceptedAt: now,
          },
        });
        return true;
      });
    },
  };
}

export type CandidateAccessRepository = ReturnType<typeof createCandidateAccessRepository>;
export type InviteContextRow = NonNullable<
  Awaited<ReturnType<CandidateAccessRepository['findInviteByHash']>>
>;
