import {
  canTransitionApplication,
  DECIDABLE_APPLICATION_STATUSES,
  HIRING_DECISIONS,
  type ApplicationStatus,
  type HiringDecision,
} from '@aiinterviewer/shared';

// Mirrors the API's decision rules (F11-S5) to show only the buttons that will work; the API
// still enforces them.

const TARGET: Record<HiringDecision, ApplicationStatus | null> = {
  ADVANCE: 'ADVANCED',
  REJECT: 'REJECTED',
  HOLD: null,
};

export function allowedDecisions(status: ApplicationStatus): HiringDecision[] {
  if (!(DECIDABLE_APPLICATION_STATUSES as readonly ApplicationStatus[]).includes(status)) return [];
  return HIRING_DECISIONS.filter((d) => {
    const to = TARGET[d];
    return to === null ? status !== 'ADVANCED' : canTransitionApplication(status, to);
  });
}
