import { randomUUID } from 'node:crypto';

import type {
  AcceptInviteRequest,
  ForgotPasswordRequest,
  LoginRequest,
  ResetPasswordRequest,
  SessionResponse,
  SignupRequest,
  UserRole,
} from '@aiinterviewer/shared';

import type { AppConfig } from '../../config';
import { BadRequestError, ConflictError, UnauthorizedError } from '../../lib/errors';
import { InvalidTokenError, signAccessToken, verifyAccessToken } from '../../lib/jwt';
import type { Logger } from '../../lib/logger';
import { mailErrorInfo, type Mailer } from '../../lib/mailer';
import { hashPassword, verifyAgainstDummy, verifyPassword } from '../../lib/password';
import { isUniqueViolation } from '../../lib/prisma';
import { createToken, hashToken } from '../../lib/tokens';
import type { AuditRecorder } from '../audit/audit.recorder';

import type { AuthRepository } from './auth.repository';
import { passwordResetEmail } from './auth.emails';
import { toSessionResponse } from './auth.mappers';

export const RESET_TOKEN_TTL_MINUTES = 60;
/**
 * A rotated refresh token presented again within this window, while its family still has a live
 * token, is treated as a benign race (two tabs refreshing at once), not as theft.
 */
export const ROTATION_GRACE_MS = 10_000;

const INVALID_CREDENTIALS = 'Invalid email or password';
const SESSION_EXPIRED = 'Your session has expired. Please sign in again.';

export interface RequestMeta {
  ip?: string;
  userAgent?: string;
}

/** What controllers turn into cookies + a response body. */
export interface IssuedSession {
  accessToken: string;
  refreshToken: string;
  session: SessionResponse;
}

/** The caller behind a valid access token, with role and org read fresh from the database. */
export interface AuthenticatedUser {
  id: string;
  orgId: string;
  role: UserRole;
}

export interface AuthServiceDeps {
  repository: AuthRepository;
  config: Pick<AppConfig, 'auth' | 'webAppUrl'>;
  mailer: Mailer;
  logger: Logger;
  /** F12-S4 sign-in events. Optional so unit tests can leave it out. */
  audit?: AuditRecorder;
  now?: () => Date;
}

function cleanMeta(meta: RequestMeta): RequestMeta {
  return { ip: meta.ip?.slice(0, 64), userAgent: meta.userAgent?.slice(0, 255) };
}

export function createAuthService({
  repository,
  config,
  mailer,
  logger,
  audit,
  now = () => new Date(),
}: AuthServiceDeps) {
  const { auth } = config;
  const refreshTtlMs = auth.refreshTokenTtlDays * 24 * 60 * 60 * 1000;

  function signAccess(user: { id: string; orgId: string; role: UserRole }): Promise<string> {
    return signAccessToken(
      { userId: user.id, orgId: user.orgId, role: user.role },
      auth.jwtAccessSecret,
      auth.accessTokenTtlSeconds,
    );
  }

  /** New login: a fresh refresh-token family plus an access token. */
  async function startSession(
    user: Parameters<typeof toSessionResponse>[0] & { orgId: string },
    meta: RequestMeta,
  ): Promise<IssuedSession> {
    const { token, tokenHash } = createToken();
    await repository.createRefreshToken({
      userId: user.id,
      familyId: randomUUID(),
      tokenHash,
      expiresAt: new Date(now().getTime() + refreshTtlMs),
      ...cleanMeta(meta),
    });
    return {
      accessToken: await signAccess(user),
      refreshToken: token,
      session: toSessionResponse(user),
    };
  }

  return {
    async signup(input: SignupRequest, meta: RequestMeta): Promise<IssuedSession> {
      if (await repository.emailExists(input.email)) {
        throw new ConflictError('An account with this email already exists. Sign in instead.');
      }
      const passwordHash = await hashPassword(input.password);
      try {
        const user = await repository.createOrgWithAdmin({
          orgName: input.orgName,
          name: input.name,
          email: input.email,
          passwordHash,
          at: now(),
        });
        return await startSession(user, meta);
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new ConflictError('An account with this email already exists. Sign in instead.');
        }
        throw err;
      }
    },

    async login(input: LoginRequest, meta: RequestMeta): Promise<IssuedSession> {
      const user = await repository.findUserByEmail(input.email);
      // Same work whether or not the user exists, so timing does not reveal registered emails.
      const valid = user
        ? await verifyPassword(user.passwordHash, input.password)
        : await verifyAgainstDummy(input.password);
      if (!user || !valid || user.status !== 'ACTIVE') {
        if (user && audit) {
          // Not awaited: an extra wait only for registered emails would undo the equal timing above.
          void audit.record({
            orgId: user.orgId,
            actorType: 'USER',
            actorId: null,
            action: 'LOGIN_FAILED',
            resourceType: 'USER',
            resourceId: user.id,
            metadata: { reason: valid ? 'ACCOUNT_INACTIVE' : 'WRONG_PASSWORD' },
            ip: cleanMeta(meta).ip,
          });
        }
        throw new UnauthorizedError(INVALID_CREDENTIALS);
      }
      const at = now();
      await repository.touchLastLogin(user.id, at);
      await audit?.record({
        orgId: user.orgId,
        actorType: 'USER',
        actorId: user.id,
        action: 'LOGIN_SUCCEEDED',
        resourceType: 'USER',
        resourceId: user.id,
        ip: cleanMeta(meta).ip,
      });
      return startSession({ ...user, lastLoginAt: at }, meta);
    },

    /** Rotates the refresh token. Presenting a rotated token again revokes the whole family. */
    async refresh(rawToken: string | undefined, meta: RequestMeta): Promise<IssuedSession> {
      if (!rawToken) throw new UnauthorizedError(SESSION_EXPIRED);
      const record = await repository.findRefreshToken(hashToken(rawToken));
      if (!record) throw new UnauthorizedError(SESSION_EXPIRED);

      const at = now();
      if (record.revokedAt) {
        const benignRace =
          at.getTime() - record.revokedAt.getTime() < ROTATION_GRACE_MS &&
          (await repository.hasActiveTokenInFamily(record.familyId, at));
        if (!benignRace) {
          await repository.revokeFamily(record.familyId, at);
          logger.warn(
            { userId: record.userId, familyId: record.familyId },
            'Refresh token reuse detected; session family revoked',
          );
        }
        throw new UnauthorizedError(SESSION_EXPIRED);
      }
      if (record.expiresAt <= at) throw new UnauthorizedError(SESSION_EXPIRED);
      if (record.user.status !== 'ACTIVE') {
        await repository.revokeFamily(record.familyId, at);
        throw new UnauthorizedError(SESSION_EXPIRED);
      }

      const { token, tokenHash } = createToken();
      const rotated = await repository.rotateRefreshToken(
        record.id,
        {
          userId: record.userId,
          familyId: record.familyId,
          tokenHash,
          expiresAt: new Date(at.getTime() + refreshTtlMs),
          ...cleanMeta(meta),
        },
        at,
      );
      // Lost a race with a concurrent refresh of the same token: let the client retry with the
      // cookies the winner set, without punishing the family.
      if (!rotated) throw new UnauthorizedError(SESSION_EXPIRED);

      return {
        accessToken: await signAccess(record.user),
        refreshToken: token,
        session: toSessionResponse(record.user),
      };
    },

    /** Ends the session family behind this refresh token. Idempotent; never fails for the client. */
    async logout(rawToken: string | undefined, meta: RequestMeta = {}): Promise<void> {
      if (!rawToken) return;
      const record = await repository.findRefreshToken(hashToken(rawToken));
      if (!record) return;
      await repository.revokeFamily(record.familyId, now());
      await audit?.record({
        orgId: record.user.orgId,
        actorType: 'USER',
        actorId: record.user.id,
        action: 'LOGOUT',
        resourceType: 'USER',
        resourceId: record.user.id,
        ip: cleanMeta(meta).ip,
      });
    },

    /** Resolves an access token to an active user. Throws UnauthorizedError otherwise. */
    async authenticate(accessToken: string | undefined): Promise<AuthenticatedUser> {
      if (!accessToken) throw new UnauthorizedError();
      let userId: string;
      try {
        ({ userId } = await verifyAccessToken(accessToken, auth.jwtAccessSecret));
      } catch (err) {
        if (err instanceof InvalidTokenError) throw new UnauthorizedError(SESSION_EXPIRED);
        throw err;
      }
      // Role and status come from the database so role changes and deactivation apply at once.
      const user = await repository.findUserById(userId);
      if (!user || user.status !== 'ACTIVE') throw new UnauthorizedError(SESSION_EXPIRED);
      return { id: user.id, orgId: user.orgId, role: user.role };
    },

    async me(userId: string): Promise<SessionResponse> {
      const user = await repository.findUserById(userId);
      if (!user || user.status !== 'ACTIVE') throw new UnauthorizedError(SESSION_EXPIRED);
      return toSessionResponse(user);
    },

    /** Always resolves the same way, whether or not the email is registered. */
    async forgotPassword({ email }: ForgotPasswordRequest): Promise<void> {
      const user = await repository.findUserByEmail(email);
      if (!user || user.status !== 'ACTIVE') return;

      const at = now();
      const { token, tokenHash } = createToken();
      await repository.replaceResetToken(
        user.id,
        tokenHash,
        new Date(at.getTime() + RESET_TOKEN_TTL_MINUTES * 60_000),
        at,
      );
      const link = `${config.webAppUrl}/reset-password?token=${encodeURIComponent(token)}`;
      // Not awaited: SMTP latency would otherwise reveal which emails exist.
      void mailer
        .send(passwordResetEmail(user.email, link, RESET_TOKEN_TTL_MINUTES))
        .catch((err: unknown) => {
          logger.error(
            { userId: user.id, ...mailErrorInfo(err) },
            'Failed to send password reset email',
          );
        });
    },

    async resetPassword({ token, password }: ResetPasswordRequest): Promise<void> {
      const invalid = new BadRequestError('This reset link is invalid or has expired.');
      const record = await repository.findUsableResetToken(hashToken(token), now());
      if (!record) throw invalid;
      const passwordHash = await hashPassword(password);
      const done = await repository.completePasswordReset(
        record.id,
        record.userId,
        passwordHash,
        now(),
      );
      if (!done) throw invalid;
      await audit?.record({
        orgId: record.user.orgId,
        actorType: 'USER',
        actorId: record.userId,
        action: 'PASSWORD_RESET',
        resourceType: 'USER',
        resourceId: record.userId,
      });
    },

    /** Creates the invited user with the invite's org + role and signs them in. */
    async acceptInvite(input: AcceptInviteRequest, meta: RequestMeta): Promise<IssuedSession> {
      const invalid = new BadRequestError('This invitation is invalid or has expired.');
      const exists = new ConflictError(
        'An account with this email already exists. Sign in instead.',
      );
      const at = now();
      const invite = await repository.findUsableInvite(hashToken(input.token), at);
      if (!invite) throw invalid;
      if (await repository.emailExists(invite.email)) throw exists;

      const passwordHash = await hashPassword(input.password);
      try {
        const user = await repository.acceptInvite(
          invite.id,
          {
            orgId: invite.orgId,
            email: invite.email,
            name: input.name,
            role: invite.role,
            passwordHash,
          },
          at,
        );
        if (!user) throw invalid;
        return await startSession(user, meta);
      } catch (err) {
        if (isUniqueViolation(err)) throw exists;
        throw err;
      }
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
