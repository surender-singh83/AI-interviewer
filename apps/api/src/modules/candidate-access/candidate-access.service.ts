import {
  CONSENT_VERSION,
  interviewLanguageSchema,
  type ApplicationStatus,
  type CandidateSession,
  type ConsentRequest,
  type PublicInvite,
} from '@aiinterviewer/shared';

import type { AppConfig } from '../../config';
import { ConflictError, UnauthorizedError } from '../../lib/errors';
import {
  InvalidTokenError,
  signCandidateSessionToken,
  verifyCandidateSessionToken,
} from '../../lib/jwt';
import type { Logger } from '../../lib/logger';
import { hashToken } from '../../lib/tokens';
import { inviteState } from '../applications/invite-state';

import type { CandidateAccessRepository, InviteContextRow } from './candidate-access.repository';

/** Applications that a recruiter has already decided on: their links stop working. */
const CLOSED_APPLICATION_STATUSES: readonly ApplicationStatus[] = ['REJECTED', 'ADVANCED'];

type LinkState = PublicInvite['state'];

/** Why a link can't be used, checked in the same order for viewing and for consenting. */
function linkState(invite: InviteContextRow | null, now: Date): LinkState {
  if (!invite) return 'INVALID';
  const app = invite.application;
  if (
    invite.revokedAt ||
    app.job.status !== 'OPEN' ||
    CLOSED_APPLICATION_STATUSES.includes(app.status)
  ) {
    return 'REVOKED';
  }
  const state = inviteState(invite, now);
  if (state === 'USED') return 'USED';
  if (state === 'EXPIRED') return 'EXPIRED';
  return 'VALID';
}

function interviewInfo(invite: InviteContextRow) {
  const { job, candidate } = invite.application;
  return {
    candidateFirstName: candidate.firstName,
    jobTitle: job.title,
    orgName: job.org.name,
    durationMinutes: job.settings?.durationMinutes ?? 30,
    maxQuestions: job.settings?.maxQuestions ?? 8,
    language: interviewLanguageSchema.catch('en').parse(job.settings?.language),
  };
}

const LINK_MESSAGES: Record<Exclude<LinkState, 'VALID'>, string> = {
  USED: 'This interview link has already been used.',
  EXPIRED: 'This interview link has expired.',
  REVOKED: 'This interview link is no longer active.',
  INVALID: 'This interview link is not valid.',
};

/** Who a candidate session belongs to (server-side only; never sent to the browser). */
export interface CandidateIdentity {
  orgId: string;
  applicationId: string;
  inviteId: string;
  jobId: string;
}

export interface CandidateAccessServiceDeps {
  repository: CandidateAccessRepository;
  config: Pick<AppConfig, 'auth' | 'candidates'>;
  logger: Logger;
  now?: () => Date;
}

/**
 * Candidate-facing invite flow (F06-S7): validate a link, record consent, and issue a candidate
 * session bound to one application. Unusable links reveal nothing about the job or candidate.
 */
export function createCandidateAccessService({
  repository,
  config,
  logger,
  now = () => new Date(),
}: CandidateAccessServiceDeps) {
  const sessionTtlSeconds = config.candidates.sessionTtlMinutes * 60;

  /**
   * The candidate behind a session cookie, with the ids the interview session routes (F09)
   * need. Throws 401 under the same conditions as `getSession`.
   */
  async function authenticate(
    sessionToken: string | undefined,
  ): Promise<{ identity: CandidateIdentity; session: CandidateSession }> {
    if (!sessionToken) throw new UnauthorizedError('Open your interview link to continue.');
    let claims;
    try {
      claims = await verifyCandidateSessionToken(sessionToken, config.auth.jwtAccessSecret);
    } catch (err) {
      if (err instanceof InvalidTokenError) {
        throw new UnauthorizedError('Your interview session has ended.');
      }
      throw err;
    }
    const invite = await repository.findSessionInvite(claims.inviteId, claims.applicationId);
    const app = invite?.application;
    if (
      !invite ||
      !app ||
      app.job.status !== 'OPEN' ||
      CLOSED_APPLICATION_STATUSES.includes(app.status)
    ) {
      throw new UnauthorizedError('Your interview session has ended.');
    }
    return {
      identity: {
        orgId: app.orgId,
        applicationId: app.id,
        inviteId: invite.id,
        jobId: app.jobId,
      },
      session: { applicationId: app.id, status: app.status, ...interviewInfo(invite) },
    };
  }

  return {
    sessionTtlSeconds,

    async viewInvite(token: string): Promise<PublicInvite> {
      const at = now();
      const invite = await repository.findInviteByHash(hashToken(token));
      const state = linkState(invite, at);
      if (state === 'EXPIRED' && invite) await repository.expireApplication(invite.applicationId);
      if (state !== 'VALID' || !invite) return { state } as PublicInvite;

      await repository.markOpened(invite.id, at);
      return {
        state: 'VALID',
        ...interviewInfo(invite),
        expiresAt: invite.expiresAt.toISOString(),
        consentVersion: CONSENT_VERSION,
      };
    },

    /** Records consent, uses up the link, and returns the session token for the cookie. */
    async consent(
      token: string,
      input: ConsentRequest,
      meta: { ip?: string; userAgent?: string },
    ): Promise<{ sessionToken: string; session: CandidateSession }> {
      const at = now();
      const invite = await repository.findInviteByHash(hashToken(token));
      const state = linkState(invite, at);
      if (state !== 'VALID' || !invite) {
        throw new ConflictError(LINK_MESSAGES[state as Exclude<LinkState, 'VALID'>], { state });
      }
      if (input.consentVersion !== CONSENT_VERSION) {
        throw new ConflictError('The consent text has changed. Reload the page and read it again.');
      }

      const recorded = await repository.recordConsent(
        invite,
        {
          consentVersion: CONSENT_VERSION,
          ip: meta.ip?.slice(0, 64) ?? null,
          userAgent: meta.userAgent?.slice(0, 255) ?? null,
        },
        at,
      );
      if (!recorded) {
        throw new ConflictError(LINK_MESSAGES.USED, { state: 'USED' });
      }
      logger.info({ applicationId: invite.applicationId }, 'Candidate consent recorded');

      const sessionToken = await signCandidateSessionToken(
        { applicationId: invite.applicationId, inviteId: invite.id },
        config.auth.jwtAccessSecret,
        sessionTtlSeconds,
      );
      return {
        sessionToken,
        session: {
          applicationId: invite.applicationId,
          status: invite.application.status,
          ...interviewInfo(invite),
        },
      };
    },

    /**
     * Resolves the candidate session cookie. The session ends early if the recruiter revokes or
     * resends the invite, rejects the candidate, or the job stops being open.
     */
    async getSession(sessionToken: string | undefined): Promise<CandidateSession> {
      return (await authenticate(sessionToken)).session;
    },

    authenticate,
  };
}

export type CandidateAccessService = ReturnType<typeof createCandidateAccessService>;
