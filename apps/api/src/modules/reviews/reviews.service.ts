import {
  canTransitionApplication,
  DECIDABLE_APPLICATION_STATUSES,
  type ApplicationStatus,
  type HiringDecision,
  type RecordDecisionResponse,
  type recordDecisionRequestSchema,
  type ReviewNote,
} from '@aiinterviewer/shared';
import type { z } from 'zod';

import { ConflictError, NotFoundError } from '../../lib/errors';
import type { Logger } from '../../lib/logger';
import type { TenantScope } from '../../lib/tenant';
import type { AuthenticatedUser } from '../auth/auth.service';
import { toDecision, toNote } from '../reports/reports.service';

import type { ReviewsRepository } from './reviews.repository';

type RecordDecisionInput = z.output<typeof recordDecisionRequestSchema>;

/** Where each decision moves the application; HOLD leaves it where it is. */
export const DECISION_TARGET: Record<HiringDecision, ApplicationStatus | null> = {
  ADVANCE: 'ADVANCED',
  REJECT: 'REJECTED',
  HOLD: null,
};

const label = (s: ApplicationStatus) => s.toLowerCase().replace('_', ' ');

/**
 * Checks a decision against the application's status. Decisions are recorded only once the
 * interview is over, and moves follow the pipeline rules (APPLICATION_STATUS_TRANSITIONS).
 * Returns the target status (null for HOLD) or throws 409.
 */
export function planDecision(
  current: ApplicationStatus,
  decision: HiringDecision,
): ApplicationStatus | null {
  if (!(DECIDABLE_APPLICATION_STATUSES as readonly ApplicationStatus[]).includes(current)) {
    throw new ConflictError(
      `A decision can be recorded once the interview is over (this candidate is ${label(current)}).`,
      { reason: 'NOT_DECIDABLE', status: current },
    );
  }
  const to = DECISION_TARGET[decision];
  if (to === null) {
    if (current === 'ADVANCED') {
      throw new ConflictError('This candidate has already been advanced.', {
        reason: 'NOT_DECIDABLE',
        status: current,
      });
    }
    return null;
  }
  if (!canTransitionApplication(current, to)) {
    throw new ConflictError(
      `A candidate who is ${label(current)} cannot be moved to ${label(to)}.`,
      {
        reason: 'INVALID_TRANSITION',
        from: current,
        to,
      },
    );
  }
  return to;
}

export interface ReviewsServiceDeps {
  repository: ReviewsRepository;
  logger: Logger;
}

/** F11-S5: hiring decisions (they move the pipeline) and review notes. */
export function createReviewsService({ repository, logger }: ReviewsServiceDeps) {
  async function loadApplication(scope: TenantScope, id: string) {
    const app = await repository.findApplication(scope, id);
    if (!app) throw new NotFoundError('Application not found');
    return app;
  }

  return {
    async recordDecision(
      user: AuthenticatedUser,
      scope: TenantScope,
      applicationId: string,
      input: RecordDecisionInput,
    ): Promise<RecordDecisionResponse> {
      const app = await loadApplication(scope, applicationId);
      const to = planDecision(app.status, input.decision);
      const row = await repository.recordDecision(scope, {
        applicationId,
        from: app.status,
        to,
        decision: input.decision,
        note: input.note ?? null,
        userId: user.id,
      });
      if (!row) {
        throw new ConflictError('The candidate was changed by someone else. Reload and try again.');
      }
      // Ids and the decision only: notes may mention the candidate.
      logger.info(
        { applicationId, decision: input.decision, from: app.status, to: to ?? app.status },
        'Hiring decision recorded',
      );
      return { decision: toDecision(row), applicationStatus: to ?? app.status };
    },

    async listNotes(scope: TenantScope, applicationId: string): Promise<{ data: ReviewNote[] }> {
      await loadApplication(scope, applicationId);
      return { data: (await repository.listNotes(scope, applicationId)).map(toNote) };
    },

    async addNote(
      user: AuthenticatedUser,
      scope: TenantScope,
      applicationId: string,
      body: string,
    ): Promise<ReviewNote> {
      await loadApplication(scope, applicationId);
      return toNote(await repository.createNote(scope, { applicationId, authorId: user.id, body }));
    },
  };
}

export type ReviewsService = ReturnType<typeof createReviewsService>;
