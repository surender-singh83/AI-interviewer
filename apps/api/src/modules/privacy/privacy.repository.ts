import type { AuditAction, AuditResourceType } from '@aiinterviewer/shared';

import type { Prisma } from '../../generated/prisma/client';
import type { PrismaClient } from '../../lib/prisma';
import { scoped, type TenantScope } from '../../lib/tenant';

// F12 data access: audit-log queries, the retention setting, the candidate data export and
// candidates past retention. Tenant-scoped throughout.

export interface AuditLogFilter {
  actorId?: string;
  action?: AuditAction;
  resourceType?: AuditResourceType;
  resourceId?: string;
  from?: Date;
  to?: Date;
}

export function createPrivacyRepository(prisma: PrismaClient) {
  return {
    async listAuditLogs(
      scope: TenantScope,
      filter: AuditLogFilter,
      page: { skip: number; take: number },
    ) {
      const where: Prisma.AuditLogWhereInput = scoped(scope, {
        ...(filter.actorId ? { actorId: filter.actorId } : {}),
        ...(filter.action ? { action: filter.action } : {}),
        ...(filter.resourceType ? { resourceType: filter.resourceType } : {}),
        ...(filter.resourceId ? { resourceId: filter.resourceId } : {}),
        ...(filter.from || filter.to
          ? {
              createdAt: {
                ...(filter.from ? { gte: filter.from } : {}),
                ...(filter.to ? { lte: filter.to } : {}),
              },
            }
          : {}),
      });
      const [items, total] = await prisma.$transaction([
        prisma.auditLog.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          ...page,
        }),
        prisma.auditLog.count({ where }),
      ]);
      return { items, total };
    },

    /** Names of the org's users among `ids` (actors of audit entries). */
    async userNames(scope: TenantScope, ids: string[]) {
      if (ids.length === 0) return new Map<string, string>();
      const users = await prisma.user.findMany({
        where: scoped(scope, { id: { in: ids } }),
        select: { id: true, name: true },
      });
      return new Map(users.map((u) => [u.id, u.name]));
    },

    async getRetentionDays(scope: TenantScope) {
      const org = await prisma.organization.findUnique({
        where: { id: scope.orgId },
        select: { retentionDays: true },
      });
      return org?.retentionDays ?? null;
    },

    async setRetentionDays(scope: TenantScope, retentionDays: number) {
      await prisma.organization.update({ where: { id: scope.orgId }, data: { retentionDays } });
    },

    /** Everything stored about one candidate (data subject access request). */
    findCandidateForExport(scope: TenantScope, id: string) {
      return prisma.candidate.findFirst({
        where: scoped(scope, { id }),
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          phone: true,
          resumeText: true,
          createdAt: true,
          updatedAt: true,
          resumeFile: {
            select: { originalName: true, mimeType: true, sizeBytes: true, createdAt: true },
          },
          applications: {
            orderBy: { createdAt: 'asc' },
            select: {
              id: true,
              status: true,
              createdAt: true,
              job: { select: { title: true } },
              consents: { select: { consentVersion: true, acceptedAt: true } },
              sessions: {
                orderBy: { createdAt: 'asc' },
                select: {
                  id: true,
                  status: true,
                  startedAt: true,
                  endedAt: true,
                  messages: {
                    orderBy: { seq: 'asc' },
                    select: { seq: true, role: true, content: true, createdAt: true },
                  },
                  events: {
                    orderBy: { createdAt: 'asc' },
                    select: { type: true, createdAt: true },
                  },
                },
              },
              evaluations: {
                where: { status: 'COMPLETED' },
                orderBy: { createdAt: 'asc' },
                select: {
                  completedAt: true,
                  overallScore: true,
                  recommendation: true,
                  summary: true,
                  strengths: true,
                  concerns: true,
                  skillScores: {
                    select: {
                      skillName: true,
                      score: true,
                      aiScore: true,
                      rationale: true,
                      evidence: true,
                    },
                  },
                },
              },
              decisions: {
                orderBy: { createdAt: 'asc' },
                select: { decision: true, note: true, createdAt: true },
              },
            },
          },
        },
      });
    },

    /** Organisations and their retention period (the job walks every tenant). */
    listRetentionSettings() {
      return prisma.organization.findMany({ select: { id: true, retentionDays: true } });
    },

    /**
     * Candidates with no activity since `cutoff`: the candidate, its applications, interviews and
     * review notes are all older, and no interview is still running.
     */
    async findExpiredCandidates(scope: TenantScope, cutoff: Date, take: number) {
      const rows = await prisma.candidate.findMany({
        where: scoped(scope, {
          updatedAt: { lt: cutoff },
          applications: {
            none: {
              OR: [
                { updatedAt: { gte: cutoff } },
                { status: 'IN_PROGRESS' as const },
                {
                  sessions: {
                    some: {
                      OR: [
                        { lastActivityAt: { gte: cutoff } },
                        { status: { in: ['ACTIVE' as const, 'PAUSED' as const] } },
                      ],
                    },
                  },
                },
                { reviewNotes: { some: { createdAt: { gte: cutoff } } } },
                { decisions: { some: { createdAt: { gte: cutoff } } } },
              ],
            },
          },
        }),
        orderBy: { updatedAt: 'asc' },
        select: { id: true },
        take,
      });
      return rows.map((r) => r.id);
    },

    findJobTitle(scope: TenantScope, jobId: string) {
      return prisma.job.findFirst({
        where: scoped(scope, { id: jobId }),
        select: { id: true, title: true },
      });
    },

    /**
     * Completed evaluations since `since` (optionally one job) with the latest decision. Scores and
     * outcomes only: no candidate fields are selected.
     */
    listCompletedEvaluations(scope: TenantScope, filter: { since: Date; jobId?: string }) {
      return prisma.evaluation.findMany({
        where: scoped(scope, {
          status: 'COMPLETED' as const,
          completedAt: { gte: filter.since },
          ...(filter.jobId ? { application: { jobId: filter.jobId } } : {}),
        }),
        orderBy: [{ completedAt: 'asc' }, { id: 'asc' }],
        select: {
          applicationId: true,
          completedAt: true,
          overallScore: true,
          aiOverallScore: true,
          recommendation: true,
          insufficientData: true,
          skillScores: { select: { skillName: true, score: true, aiScore: true } },
          application: {
            select: {
              decisions: { orderBy: { createdAt: 'desc' }, take: 1, select: { decision: true } },
            },
          },
        },
      });
    },
  };
}

export type PrivacyRepository = ReturnType<typeof createPrivacyRepository>;
