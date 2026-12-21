import type { SessionState } from '@aiinterviewer/shared';

// F09-S11 — what the candidate reads once the interview is over, by how it ended. Never says
// anything about how they did: scores are for the hiring team, and a human decides.

export interface CompletionCopy {
  /** `done` for a completed interview, `closed` when it ended without being completed. */
  tone: 'done' | 'closed';
  title: string;
  body: string[];
}

const NEXT_STEPS =
  'Your answers have been saved and sent to the hiring team, who review every interview themselves. They will contact you about next steps.';
const CLOSE_WINDOW = 'You can close this window now.';
const CONTACT =
  'If you think this is a mistake, contact the hiring team that invited you; only they can arrange a new interview.';

export function completionCopy(
  session: Pick<SessionState, 'status' | 'endReason'>,
): CompletionCopy {
  if (session.status === 'ABANDONED') {
    return {
      tone: 'closed',
      title: 'This interview was closed',
      body: ['It was closed after a long time without activity.', CONTACT],
    };
  }
  if (session.status === 'TERMINATED') {
    return { tone: 'closed', title: 'This interview has ended', body: [CONTACT] };
  }
  const why =
    session.endReason === 'TIME_UP'
      ? 'The time for this interview ran out.'
      : session.endReason === 'CANDIDATE_ENDED'
        ? 'You ended the interview.'
        : null;
  return {
    tone: 'done',
    title: 'Thank you, your interview is complete',
    body: [...(why ? [why] : []), NEXT_STEPS, CLOSE_WINDOW],
  };
}
