import type { UserRole } from '@aiinterviewer/shared';

import type { PrismaClient } from '../../lib/prisma';

/**
 * Identity data access. Lookups here are deliberately NOT tenant-scoped: they resolve *who* is
 * calling (by email at login, by id from a verified token, by hashed token from a cookie or email
 * link). Everything they return is then pinned to that user's own `orgId`.
 */
export function createAuthRepository(prisma: PrismaClient) {
  const withOrg = { org: { select: { id: true, name: true } } } as const;

  return {
    findUserByEmail(email: string) {
      return prisma.user.findUnique({ where: { email }, include: withOrg });
    },

    findUserById(id: string) {
      return prisma.user.findUnique({ where: { id }, include: withOrg });
    },

    emailExists(email: string): Promise<boolean> {
      return prisma.user.count({ where: { email } }).then((n) => n > 0);
    },

    createOrgWithAdmin(input: {
      orgName: string;
      name: string;
      email: string;
      passwordHash: string;
      at: Date;
    }) {
      return prisma.user.create({
        data: {
          email: input.email,
          name: input.name,
          passwordHash: input.passwordHash,
          role: 'ADMIN',
          lastLoginAt: input.at,
          org: { create: { name: input.orgName } },
        },
        include: withOrg,
      });
    },

    touchLastLogin(userId: string, at: Date) {
      return prisma.user.update({ where: { id: userId }, data: { lastLoginAt: at } });
    },

    // --- Refresh tokens ---

    createRefreshToken(data: {
      userId: string;
      familyId: string;
      tokenHash: string;
      expiresAt: Date;
      userAgent?: string;
      ip?: string;
    }) {
      return prisma.refreshToken.create({ data });
    },

    findRefreshToken(tokenHash: string) {
      return prisma.refreshToken.findUnique({
        where: { tokenHash },
        include: { user: { include: withOrg } },
      });
    },

    /**
     * Atomically revokes `oldId` and issues its successor in the same family. Returns null if the
     * old token was already revoked by a concurrent request (the caller treats that as reuse).
     */
    rotateRefreshToken(
      oldId: string,
      next: {
        userId: string;
        familyId: string;
        tokenHash: string;
        expiresAt: Date;
        userAgent?: string;
        ip?: string;
      },
      at: Date,
    ) {
      return prisma.$transaction(async (tx) => {
        const { count } = await tx.refreshToken.updateMany({
          where: { id: oldId, revokedAt: null },
          data: { revokedAt: at },
        });
        if (count === 0) return null;
        return tx.refreshToken.create({ data: next });
      });
    },

    hasActiveTokenInFamily(familyId: string, now: Date): Promise<boolean> {
      return prisma.refreshToken
        .count({ where: { familyId, revokedAt: null, expiresAt: { gt: now } } })
        .then((n) => n > 0);
    },

    revokeFamily(familyId: string, at: Date) {
      return prisma.refreshToken.updateMany({
        where: { familyId, revokedAt: null },
        data: { revokedAt: at },
      });
    },

    revokeAllForUser(userId: string, at: Date) {
      return prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: at },
      });
    },

    // --- Password reset ---

    /** Invalidates earlier unused links, then stores the new one: only the latest link works. */
    replaceResetToken(userId: string, tokenHash: string, expiresAt: Date, at: Date) {
      return prisma.$transaction([
        prisma.passwordResetToken.updateMany({
          where: { userId, usedAt: null },
          data: { usedAt: at },
        }),
        prisma.passwordResetToken.create({ data: { userId, tokenHash, expiresAt } }),
      ]);
    },

    findUsableResetToken(tokenHash: string, now: Date) {
      return prisma.passwordResetToken.findFirst({
        where: { tokenHash, usedAt: null, expiresAt: { gt: now } },
        include: { user: true },
      });
    },

    /**
     * Sets the new password, burns the token (single use, guarded against a concurrent second use)
     * and signs the user out everywhere. Returns false if the token was used in the meantime.
     */
    completePasswordReset(tokenId: string, userId: string, passwordHash: string, at: Date) {
      return prisma.$transaction(async (tx) => {
        const { count } = await tx.passwordResetToken.updateMany({
          where: { id: tokenId, usedAt: null },
          data: { usedAt: at },
        });
        if (count === 0) return false;
        await tx.user.update({ where: { id: userId }, data: { passwordHash } });
        await tx.refreshToken.updateMany({
          where: { userId, revokedAt: null },
          data: { revokedAt: at },
        });
        return true;
      });
    },

    // --- Invites (acceptance creates an identity, so it lives here) ---

    findUsableInvite(tokenHash: string, now: Date) {
      return prisma.userInvite.findFirst({
        where: { tokenHash, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } },
        include: { org: { select: { id: true, name: true } } },
      });
    },

    /** Creates the user in the invite's org and marks the invite accepted, or returns null if it was accepted concurrently. */
    acceptInvite(
      inviteId: string,
      user: { orgId: string; email: string; name: string; role: UserRole; passwordHash: string },
      at: Date,
    ) {
      return prisma.$transaction(async (tx) => {
        const { count } = await tx.userInvite.updateMany({
          where: { id: inviteId, acceptedAt: null, revokedAt: null },
          data: { acceptedAt: at },
        });
        if (count === 0) return null;
        return tx.user.create({ data: { ...user, lastLoginAt: at }, include: withOrg });
      });
    },
  };
}

export type AuthRepository = ReturnType<typeof createAuthRepository>;
export type UserWithOrg = NonNullable<Awaited<ReturnType<AuthRepository['findUserById']>>>;
