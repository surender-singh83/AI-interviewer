import type { ApplicationStatus } from '@aiinterviewer/shared';

import type { Prisma } from '../../generated/prisma/client';
import type { PrismaClient } from '../../lib/prisma';
import { scoped, type TenantScope } from '../../lib/tenant';
import type { CandidateFields } from '../candidates/candidates.repository';

import { inviteSelect } from './invite-state';

const itemInclude = {
  candidate: {
    select: { id: true, firstName: true, lastName: true, email: true, resumeFileId: true },
  },
  invites: { select: inviteSelect, orderBy: { createdAt: 'desc' }, take: 1 },
  consents: { select: { acceptedAt: true }, orderBy: { acceptedAt: 'desc' }, take: 1 },
} as const satisfies Prisma.ApplicationInclude;

/**
 * An INVITED application whose invite ran out unused. Revoked invites don't count (revoking
 * moves the application back to NEW), and a used invite means the candidate already consented.
 */
function staleInvitedWhere(now: Date): Prisma.ApplicationWhereInput {
  return {
    status: 'INVITED',
    invites: {
      some: {},
      none: { revokedAt: null, OR: [{ usedAt: { not: null } }, { expiresAt: { gt: now } }] },
    },
  };
}

/** Applications (a candidate in a job's pipeline) and their invites. Tenant-scoped throughout. */
export function createApplicationsRepository(prisma: PrismaClient) {
  function findItem(scope: TenantScope, id: string) {
    return prisma.application.findFirst({ where: scoped(scope, { id }), include: itemInclude });
  }

  return {
    findItem,

    findJob(scope: TenantScope, jobId: string) {
      return prisma.job.findFirst({
        where: scoped(scope, { id: jobId }),
        select: {
          id: true,
          title: true,
          status: true,
          org: { select: { name: true } },
          settings: { select: { durationMinutes: true } },
        },
      });
    },

    /** Application with what an invite email needs. */
    findForInvite(scope: TenantScope, id: string) {
      return prisma.application.findFirst({
        where: scoped(scope, { id }),
        select: {
          id: true,
          status: true,
          candidate: { select: { firstName: true, email: true } },
          job: {
            select: {
              title: true,
              status: true,
              org: { select: { name: true } },
              settings: { select: { durationMinutes: true } },
              // F08-S11: invites need an APPROVED interview template.
              templates: {
                where: scoped(scope, { status: 'APPROVED' as const }),
                select: { id: true },
                take: 1,
              },
            },
          },
        },
      });
    },

    /** Persists EXPIRED for invited applications whose link ran out (lazy, on read). */
    async expireStale(scope: TenantScope, now: Date, filter: { jobId?: string; id?: string }) {
      await prisma.application.updateMany({
        where: scoped(scope, { ...filter, ...staleInvitedWhere(now) }),
        data: { status: 'EXPIRED' },
      });
    },

    async list(
      scope: TenantScope,
      jobId: string,
      filter: { status?: ApplicationStatus; search?: string; skip: number; take: number },
    ) {
      const where: Prisma.ApplicationWhereInput = scoped(scope, {
        jobId,
        ...(filter.status ? { status: filter.status } : {}),
        ...(filter.search
          ? {
              candidate: {
                OR: [
                  { firstName: { contains: filter.search, mode: 'insensitive' } },
                  { lastName: { contains: filter.search, mode: 'insensitive' } },
                  { email: { contains: filter.search, mode: 'insensitive' } },
                ],
              },
            }
          : {}),
      });
      const [items, total] = await prisma.$transaction([
        prisma.application.findMany({
          where,
          include: itemInclude,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          skip: filter.skip,
          take: filter.take,
        }),
        prisma.application.count({ where }),
      ]);
      return { items, total };
    },

    findCandidate(scope: TenantScope, id: string) {
      return prisma.candidate.findFirst({ where: scoped(scope, { id }), select: { id: true } });
    },

    findCandidateByEmail(scope: TenantScope, email: string) {
      return prisma.candidate.findFirst({ where: scoped(scope, { email }), select: { id: true } });
    },

    createCandidate(scope: TenantScope, fields: CandidateFields) {
      return prisma.candidate.create({
        data: { ...fields, orgId: scope.orgId },
        select: { id: true },
      });
    },

    /** Duplicate (job, candidate) → P2002. */
    async create(scope: TenantScope, jobId: string, candidateId: string) {
      const { id } = await prisma.application.create({
        data: { orgId: scope.orgId, jobId, candidateId },
        select: { id: true },
      });
      return findItem(scope, id);
    },

    /** Moves `from` → `to` only if still in `from`. Returns false when nothing matched. */
    async setStatus(
      scope: TenantScope,
      id: string,
      from: ApplicationStatus,
      to: ApplicationStatus,
    ) {
      const { count } = await prisma.application.updateMany({
        where: scoped(scope, { id, status: from }),
        data: { status: to },
      });
      return count > 0;
    },

    /**
     * Issues a new invite: revokes every earlier one (single active invite per application) and
     * moves the application to INVITED, as long as it is still in one of `fromStatuses`.
     * Returns the new invite id, or null if the application changed meanwhile.
     */
    async issueInvite(
      scope: TenantScope,
      id: string,
      invite: { tokenHash: string; expiresAt: Date; sentById: string },
      fromStatuses: readonly ApplicationStatus[],
      now: Date,
    ) {
      return prisma.$transaction(async (tx) => {
        const { count } = await tx.application.updateMany({
          where: scoped(scope, { id, status: { in: [...fromStatuses] } }),
          data: { status: 'INVITED' },
        });
        if (count === 0) return null;
        await tx.interviewInvite.updateMany({
          where: { applicationId: id, revokedAt: null },
          data: { revokedAt: now },
        });
        const created = await tx.interviewInvite.create({
          data: { applicationId: id, ...invite },
          select: { id: true },
        });
        return created.id;
      });
    },

    async markInviteSent(inviteId: string, now: Date) {
      await prisma.interviewInvite.update({ where: { id: inviteId }, data: { sentAt: now } });
    },

    /**
     * Revokes the application's live invite and moves it back to NEW. Returns false if there was
     * nothing to revoke (or the application is not in this tenant).
     */
    async revokeInvite(scope: TenantScope, id: string, now: Date) {
      return prisma.$transaction(async (tx) => {
        const { count } = await tx.application.updateMany({
          where: scoped(scope, {
            id,
            status: { in: ['INVITED', 'EXPIRED'] as ApplicationStatus[] },
          }),
          data: { status: 'NEW' },
        });
        if (count === 0) return false;
        await tx.interviewInvite.updateMany({
          where: { applicationId: id, revokedAt: null },
          data: { revokedAt: now },
        });
        return true;
      });
    },

    // --- CSV import ---

    findCandidatesByEmail(scope: TenantScope, emails: string[]) {
      return prisma.candidate.findMany({
        where: scoped(scope, { email: { in: emails } }),
        select: { id: true, email: true },
      });
    },

    findJobCandidateIds(scope: TenantScope, jobId: string, candidateIds: string[]) {
      return prisma.application.findMany({
        where: scoped(scope, { jobId, candidateId: { in: candidateIds } }),
        select: { candidateId: true },
      });
    },

    /**
     * Upserts every candidate by email and adds the ones not yet in the job, in one transaction.
     * Returns how many applications were created.
     */
    async importCandidates(scope: TenantScope, jobId: string, rows: CandidateFields[]) {
      return prisma.$transaction(
        async (tx) => {
          const ids: string[] = [];
          for (const row of rows) {
            const { id } = await tx.candidate.upsert({
              where: { orgId_email: { orgId: scope.orgId, email: row.email } },
              create: { ...row, orgId: scope.orgId },
              update: {
                firstName: row.firstName,
                lastName: row.lastName,
                ...(row.phone ? { phone: row.phone } : {}),
              },
              select: { id: true },
            });
            ids.push(id);
          }
          const { count } = await tx.application.createMany({
            data: ids.map((candidateId) => ({ orgId: scope.orgId, jobId, candidateId })),
            skipDuplicates: true,
          });
          return count;
        },
        { timeout: 30_000 },
      );
    },
  };
}

export type ApplicationsRepository = ReturnType<typeof createApplicationsRepository>;
export type ApplicationRow = NonNullable<Awaited<ReturnType<ApplicationsRepository['findItem']>>>;
