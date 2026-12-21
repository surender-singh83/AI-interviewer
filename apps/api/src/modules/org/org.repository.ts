import type { UserRole, UserStatus } from '@aiinterviewer/shared';

import type { PrismaClient } from '../../lib/prisma';
import { scoped, type TenantScope } from '../../lib/tenant';

const userSelect = {
  id: true,
  email: true,
  name: true,
  role: true,
  status: true,
  lastLoginAt: true,
  createdAt: true,
} as const;

/** Team data access. Every query is tenant-scoped through `scoped(scope, …)` (F04-S6). */
export function createOrgRepository(prisma: PrismaClient) {
  return {
    findOrg(scope: TenantScope) {
      return prisma.organization.findUnique({
        where: { id: scope.orgId },
        select: { id: true, name: true },
      });
    },

    async listUsers(scope: TenantScope, page: { skip: number; take: number }) {
      const where = scoped(scope);
      const [items, total] = await prisma.$transaction([
        prisma.user.findMany({
          where,
          select: userSelect,
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          ...page,
        }),
        prisma.user.count({ where }),
      ]);
      return { items, total };
    },

    findUser(scope: TenantScope, id: string) {
      return prisma.user.findFirst({ where: scoped(scope, { id }), select: userSelect });
    },

    /** Returns the updated user, or null if it does not exist in this tenant. */
    async updateUser(
      scope: TenantScope,
      id: string,
      data: { role?: UserRole; status?: UserStatus },
    ) {
      const { count } = await prisma.user.updateMany({ where: scoped(scope, { id }), data });
      if (count === 0) return null;
      return prisma.user.findFirst({ where: scoped(scope, { id }), select: userSelect });
    },

    revokeUserSessions(scope: TenantScope, userId: string, at: Date) {
      return prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null, user: scoped(scope) },
        data: { revokedAt: at },
      });
    },

    listPendingInvites(scope: TenantScope, now: Date) {
      return prisma.userInvite.findMany({
        where: scoped(scope, { acceptedAt: null, revokedAt: null, expiresAt: { gt: now } }),
        include: { invitedBy: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
      });
    },

    /** Replaces any pending invite for the same email in this org with a new one. */
    createInvite(
      scope: TenantScope,
      data: {
        email: string;
        role: UserRole;
        tokenHash: string;
        expiresAt: Date;
        invitedById: string;
      },
      at: Date,
    ) {
      return prisma.$transaction(async (tx) => {
        await tx.userInvite.updateMany({
          where: scoped(scope, { email: data.email, acceptedAt: null, revokedAt: null }),
          data: { revokedAt: at },
        });
        return tx.userInvite.create({
          data: { ...data, orgId: scope.orgId },
          include: { invitedBy: { select: { name: true } } },
        });
      });
    },

    /** True if a pending invite with this id existed in this tenant and is now revoked. */
    async revokeInvite(scope: TenantScope, id: string, at: Date): Promise<boolean> {
      const { count } = await prisma.userInvite.updateMany({
        where: scoped(scope, { id, acceptedAt: null, revokedAt: null }),
        data: { revokedAt: at },
      });
      return count > 0;
    },
  };
}

export type OrgRepository = ReturnType<typeof createOrgRepository>;
