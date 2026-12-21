import type {
  ActivityItem,
  HiringDecision,
  Recommendation,
  SessionEndReason,
  SessionEventType,
  SessionMessageRole,
} from '@aiinterviewer/shared';

// Display labels and formatting for F11. Keys are exhaustive, so a new enum value fails the
// typecheck here.

export const RECOMMENDATION_LABELS: Record<Recommendation, string> = {
  STRONG_YES: 'Strong yes',
  YES: 'Yes',
  MAYBE: 'Maybe',
  NO: 'No',
};

type BadgeVariant = 'secondary' | 'success' | 'warning' | 'outline' | 'destructive' | 'default';

export const RECOMMENDATION_BADGE: Record<Recommendation, BadgeVariant> = {
  STRONG_YES: 'success',
  YES: 'success',
  MAYBE: 'warning',
  NO: 'outline',
};

export const DECISION_LABELS: Record<HiringDecision, string> = {
  ADVANCE: 'Advanced',
  REJECT: 'Rejected',
  HOLD: 'On hold',
};

export const DECISION_ACTION_LABELS: Record<HiringDecision, string> = {
  ADVANCE: 'Advance',
  REJECT: 'Reject',
  HOLD: 'Put on hold',
};

export const ROLE_LABELS: Record<SessionMessageRole, string> = {
  INTERVIEWER: 'Interviewer',
  CANDIDATE: 'Candidate',
  SYSTEM: 'System',
};

export const END_REASON_LABELS: Record<SessionEndReason, string> = {
  QUESTIONS_EXHAUSTED: 'All questions covered',
  TIME_UP: 'Time ran out',
  CANDIDATE_ENDED: 'Ended by the candidate',
  INACTIVITY: 'Ended after inactivity',
  POLICY_VIOLATION: 'Ended by the system',
};

export const EVENT_LABELS: Record<SessionEventType, string> = {
  TAB_HIDDEN: 'Left the interview tab',
  TAB_VISIBLE: 'Came back to the tab',
  PASTE: 'Pasted text',
  RECONNECT: 'Reconnected',
  TIME_WARNING: 'Time warning shown',
  PAUSED: 'Interview paused',
  RESUMED: 'Interview resumed',
};

/** "4.25" — always two decimals, "—" when missing. */
export function formatScore(score: number | null | undefined): string {
  return score === null || score === undefined ? '—' : score.toFixed(2);
}

/** One line for the activity feed (the candidate and job are rendered as links around it). */
export function activityVerb(item: ActivityItem): string {
  switch (item.type) {
    case 'INTERVIEW_COMPLETED':
      return 'finished the interview';
    case 'INTERVIEW_ABANDONED':
      return 'left the interview unfinished';
    case 'EVALUATION_COMPLETED':
      return item.recommendation
        ? `was evaluated: ${RECOMMENDATION_LABELS[item.recommendation].toLowerCase()}`
        : 'was evaluated: insufficient data';
    case 'DECISION_RECORDED':
      return `was ${DECISION_LABELS[item.decision ?? 'HOLD'].toLowerCase()}${
        item.actorName ? ` by ${item.actorName}` : ''
      }`;
  }
}

/** DOM id of a transcript message, so evidence can link to it. */
export const messageAnchor = (seq: number) => `message-${seq}`;
