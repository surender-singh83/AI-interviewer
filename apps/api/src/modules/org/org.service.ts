import type {
  CreateInviteRequest,
  Invite,
  OrgUser,
  PaginationMeta,
  PaginationQuery,
  UpdateOrgUserRequest,
} from '@aiinterviewer/shared';

import type { AppConfig } from '../../config';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
} from '../../lib/errors';
import type { Logger } from '../../lib/logger';
import { mailErrorInfo, type Mailer } from '../../lib/mailer';
import type { TenantScope } from '../../lib/tenant';
import { createToken } from '../../lib/tokens';
import type { AuthenticatedUser } from '../../middleware/auth';
import { inviteEmail } from '../auth/auth.emails';
import { toAuthUser } from '../auth/auth.mappers';

import type { OrgRepository } from './org.repository';

export const INVITE_TTL_DAYS = 7;

type UserRow = NonNullable<Awaited<ReturnType<OrgRepository['findUser']>>>;
type InviteRow = Awaited<ReturnType<OrgRepository['listPendingInvites']>>[number];

function toOrgUser(user: UserRow): OrgUser {
  return { ...toAuthUser(user), createdAt: user.createdAt.toISOString() };
}

function toInvite(invite: InviteRow): Invite {
  return {
    id: invite.id,
    email: invite.email,
    role: invite.role,
    expiresAt: invite.expiresAt.toISOString(),
    createdAt: invite.createdAt.toISOString(),
    invitedBy: invite.invitedBy?.name ?? null,
  };
}

export interface OrgServiceDeps {
  repository: OrgRepository;
  /** Global identity check (emails are unique across all organisations). */
  isEmailRegistered: (email: string) => Promise<boolean>;
  config: Pick<AppConfig, 'webAppUrl'>;
  mailer: Mailer;
  logger: Logger;
  now?: () => Date;
}

/** Team management for org admins. Every call is pinned to the caller's tenant scope. */
export function createOrgService({
  repository,
  isEmailRegistered,
  config,
  mailer,
  logger,
  now = () => new Date(),
}: OrgServiceDeps) {
  return {
    async listUsers(
      scope: TenantScope,
      { page, pageSize }: PaginationQuery,
    ): Promise<{ data: OrgUser[]; meta: PaginationMeta }> {
      const { items, total } = await repository.listUsers(scope, {
        skip: (page - 1) * pageSize,
        take: pageSize,
      });
      return { data: items.map(toOrgUser), meta: { page, pageSize, total } };
    },

    async updateUser(
      actor: AuthenticatedUser,
      scope: TenantScope,
      userId: string,
      patch: UpdateOrgUserRequest,
    ): Promise<OrgUser> {
      // Guarantees the org always keeps at least one active admin: the acting admin.
      if (userId === actor.id) {
        throw new ForbiddenError('You cannot change your own role or status.');
      }
      const updated = await repository.updateUser(scope, userId, patch);
      if (!updated) throw new NotFoundError('User not found');
      if (patch.status === 'DEACTIVATED') {
        await repository.revokeUserSessions(scope, userId, now());
      }
      return toOrgUser(updated);
    },

    async listInvites(scope: TenantScope): Promise<Invite[]> {
      return (await repository.listPendingInvites(scope, now())).map(toInvite);
    },

    async createInvite(
      actor: AuthenticatedUser,
      scope: TenantScope,
      { email, role }: CreateInviteRequest,
    ): Promise<Invite> {
      if (await isEmailRegistered(email)) {
        throw new ConflictError('A user with this email already exists.');
      }
      const [org, inviter] = await Promise.all([
        repository.findOrg(scope),
        repository.findUser(scope, actor.id),
      ]);
      if (!org || !inviter) throw new NotFoundError('Organisation not found');

      const at = now();
      const { token, tokenHash } = createToken();
      const invite = await repository.createInvite(
        scope,
        {
          email,
          role,
          tokenHash,
          expiresAt: new Date(at.getTime() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000),
          invitedById: actor.id,
        },
        at,
      );

      const link = `${config.webAppUrl}/accept-invite?token=${encodeURIComponent(token)}`;
      try {
        await mailer.send(
          inviteEmail(email, {
            orgName: org.name,
            inviterName: inviter.name,
            role,
            link,
            ttlDays: INVITE_TTL_DAYS,
          }),
        );
      } catch (err) {
        logger.error({ inviteId: invite.id, ...mailErrorInfo(err) }, 'Failed to send invite email');
        throw new ServiceUnavailableError(
          'The invitation was saved but the email could not be sent. Try inviting again.',
        );
      }
      return toInvite(invite);
    },

    async revokeInvite(scope: TenantScope, inviteId: string): Promise<void> {
      if (!(await repository.revokeInvite(scope, inviteId, now()))) {
        throw new NotFoundError('Invite not found');
      }
    },
  };
}

export type OrgService = ReturnType<typeof createOrgService>;
