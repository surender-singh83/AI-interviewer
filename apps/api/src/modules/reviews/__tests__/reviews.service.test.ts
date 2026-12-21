import {
  APPLICATION_STATUSES,
  type ApplicationStatus,
  type HiringDecision,
} from '@aiinterviewer/shared';
import { describe, expect, it, vi } from 'vitest';

import { ConflictError, NotFoundError } from '../../../lib/errors';
import { silentLogger } from '../../../test/helpers';
import { planDecision, createReviewsService } from '../reviews.service';
import type { ReviewsRepository } from '../reviews.repository';

// F11-S5 — decision rules (exhaustive over statuses × decisions) and the service's error paths.

const allowed: Record<
  ApplicationStatus,
  Partial<Record<HiringDecision, ApplicationStatus | null>>
> = {
  NEW: {},
  INVITED: {},
  EXPIRED: {},
  IN_PROGRESS: {},
  REJECTED: {},
  COMPLETED: { ADVANCE: 'ADVANCED', REJECT: 'REJECTED', HOLD: null },
  EVALUATED: { ADVANCE: 'ADVANCED', REJECT: 'REJECTED', HOLD: null },
  ADVANCED: { REJECT: 'REJECTED' },
};

describe('planDecision', () => {
  for (const status of APPLICATION_STATUSES) {
    for (const decision of ['ADVANCE', 'REJECT', 'HOLD'] as const) {
      const expected = allowed[status][decision];
      if (expected === undefined) {
        it(`${decision} from ${status} → 409`, () => {
          expect(() => planDecision(status, decision)).toThrow(ConflictError);
        });
      } else {
        it(`${decision} from ${status} → ${expected ?? 'unchanged'}`, () => {
          expect(planDecision(status, decision)).toBe(expected);
        });
      }
    }
  }
});

const user = { id: 'u1', orgId: 'o1', role: 'RECRUITER' } as never;
const scope = { orgId: 'o1' };

function service(overrides: Partial<ReviewsRepository>) {
  const repository = {
    findApplication: vi.fn(),
    recordDecision: vi.fn(),
    listNotes: vi.fn(),
    createNote: vi.fn(),
    ...overrides,
  } as unknown as ReviewsRepository;
  return { repository, svc: createReviewsService({ repository, logger: silentLogger }) };
}

describe('createReviewsService', () => {
  it('404 for an unknown application', async () => {
    const { svc } = service({ findApplication: vi.fn().mockResolvedValue(null) });
    await expect(
      svc.recordDecision(user, scope, 'a1', { decision: 'HOLD', note: null }),
    ).rejects.toThrow(NotFoundError);
    await expect(svc.listNotes(scope, 'a1')).rejects.toThrow(NotFoundError);
    await expect(svc.addNote(user, scope, 'a1', 'hi')).rejects.toThrow(NotFoundError);
  });

  it('409 when the application changed between read and write', async () => {
    const { svc, repository } = service({
      findApplication: vi.fn().mockResolvedValue({ id: 'a1', status: 'EVALUATED' }),
      recordDecision: vi.fn().mockResolvedValue(null),
    });
    await expect(
      svc.recordDecision(user, scope, 'a1', { decision: 'ADVANCE', note: 'ok' }),
    ).rejects.toThrow(/changed by someone else/);
    expect(repository.recordDecision).toHaveBeenCalledWith(scope, {
      applicationId: 'a1',
      from: 'EVALUATED',
      to: 'ADVANCED',
      decision: 'ADVANCE',
      note: 'ok',
      userId: 'u1',
    });
  });

  it('HOLD passes no target and reports the unchanged status', async () => {
    const createdAt = new Date('2026-12-01T00:00:00Z');
    const { svc, repository } = service({
      findApplication: vi.fn().mockResolvedValue({ id: 'a1', status: 'COMPLETED' }),
      recordDecision: vi.fn().mockResolvedValue({
        id: 'd1',
        decision: 'HOLD',
        note: null,
        createdAt,
        decidedBy: { id: 'u1', name: 'Riley' },
      }),
    });
    const res = await svc.recordDecision(user, scope, 'a1', { decision: 'HOLD', note: null });
    expect(res).toEqual({
      applicationStatus: 'COMPLETED',
      decision: {
        id: 'd1',
        decision: 'HOLD',
        note: null,
        decidedBy: { id: 'u1', name: 'Riley' },
        createdAt: createdAt.toISOString(),
      },
    });
    expect(vi.mocked(repository.recordDecision).mock.calls[0]![1].to).toBeNull();
  });
});
