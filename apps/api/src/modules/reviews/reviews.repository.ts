import type { ApplicationStatus, HiringDecision } from '@aiinterviewer/shared';

import type { PrismaClient } from '../../lib/prisma';
import { scoped, type TenantScope } from '../../lib/tenant';
import { decisionInclude, noteInclude } from '../reports/reports.repository';

// F11-S5 data access: hiring decisions and review notes. Tenant-scoped by `orgId`. Notes are
// free text written by staff and may mention the candidate: never logged.

export function createReviewsRepository(prisma: PrismaClient) {
  return {
    findApplication(scope: TenantScope, id: string) {
      return prisma.application.findFirst({
        where: scoped(scope, { id }),
        select: { id: true, status: true },
      });
    },

    /**
     * Records a decision and, when `to` is given, moves the application from `from` to `to` in
     * the same transaction. Null when the application changed in between (optimistic check).
     */
    recordDecision(
      scope: TenantScope,
      input: {
        applicationId: string;
        from: ApplicationStatus;
        to: ApplicationStatus | null;
        decision: HiringDecision;
        note: string | null;
        userId: string;
      },
    ) {
      return prisma.$transaction(async (tx) => {
        const moved = await tx.application.updateMany({
          where: scoped(scope, { id: input.applicationId, status: input.from }),
          // Without a move, still touch the row: the status check above is the optimistic lock.
          data: { status: input.to ?? input.from, updatedAt: new Date() },
        });
        if (moved.count === 0) return null;
        return tx.applicationDecision.create({
          data: {
            orgId: scope.orgId,
            applicationId: input.applicationId,
            decision: input.decision,
            note: input.note,
            decidedById: input.userId,
          },
          include: decisionInclude,
        });
      });
    },

    listNotes(scope: TenantScope, applicationId: string) {
      return prisma.reviewNote.findMany({
        where: scoped(scope, { applicationId }),
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        include: noteInclude,
      });
    },

    createNote(
      scope: TenantScope,
      input: { applicationId: string; authorId: string; body: string },
    ) {
      return prisma.reviewNote.create({
        data: { orgId: scope.orgId, ...input },
        include: noteInclude,
      });
    },
  };
}

export type ReviewsRepository = ReturnType<typeof createReviewsRepository>;
