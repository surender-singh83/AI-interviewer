import type { SessionEndReason, SessionMessageRole, SessionStatus } from '@aiinterviewer/shared';

// F09-S2 — interview orchestrator. Pure flow control: given the approved template, the session's
// progress and (after an answer) the answer signal, decide what happens next. The LLM only words
// the decision (S3/S5); it never decides flow, timing or when the interview ends. No I/O here, so
// every rule is unit-tested in isolation.

// ---------------------------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------------------------

export interface OrchestratorConfig {
  /** Follow-ups allowed per planned question. */
  maxFollowUpsPerQuestion: number;
  /** Re-asks allowed per question after a non-answer (clarification, off-topic, manipulation). */
  maxRedirectsPerQuestion: number;
  /** Time a follow-up is expected to take; one is only asked if this much slack is left. */
  followUpSeconds: number;
  /** Time kept back for the closing message; at or below it the interview wraps up. */
  wrapUpReserveSeconds: number;
  /** A new planned question is only started if at least this much time is left (after reserve). */
  minQuestionSeconds: number;
  /** Remaining-time warnings, in minutes. */
  timeWarningMinutes: readonly number[];
  /** ACTIVE with no candidate activity for this long → PAUSED. */
  pauseAfterInactiveSeconds: number;
  /** No candidate activity for this long (measured while PAUSED) → ABANDONED. */
  abandonAfterInactiveSeconds: number;
  /** Extra time after the duration so a candidate mid-answer can still submit. */
  timeUpGraceSeconds: number;
}

export const DEFAULT_ORCHESTRATOR_CONFIG: OrchestratorConfig = {
  maxFollowUpsPerQuestion: 2,
  maxRedirectsPerQuestion: 1,
  followUpSeconds: 120,
  wrapUpReserveSeconds: 60,
  minQuestionSeconds: 90,
  timeWarningMinutes: [5, 1],
  pauseAfterInactiveSeconds: 10 * 60,
  abandonAfterInactiveSeconds: 30 * 60,
  timeUpGraceSeconds: 30,
};

/** The env-configurable rules (S7, `config.sessions`) on top of the defaults. */
export function orchestratorConfigFrom(settings: {
  pauseAfterInactiveSeconds: number;
  abandonAfterInactiveSeconds: number;
  timeWarningMinutes: readonly number[];
  timeUpGraceSeconds: number;
  maxFollowUpsPerQuestion: number;
}): OrchestratorConfig {
  return {
    ...DEFAULT_ORCHESTRATOR_CONFIG,
    pauseAfterInactiveSeconds: settings.pauseAfterInactiveSeconds,
    abandonAfterInactiveSeconds: settings.abandonAfterInactiveSeconds,
    timeWarningMinutes: [...settings.timeWarningMinutes],
    timeUpGraceSeconds: settings.timeUpGraceSeconds,
    maxFollowUpsPerQuestion: settings.maxFollowUpsPerQuestion,
  };
}

// ---------------------------------------------------------------------------------------------
// State machine (§5.2)
// ---------------------------------------------------------------------------------------------

export type SessionTransition = 'START' | 'PAUSE' | 'RESUME' | 'COMPLETE' | 'ABANDON' | 'TERMINATE';

const TRANSITIONS: Record<SessionTransition, Partial<Record<SessionStatus, SessionStatus>>> = {
  START: { NOT_STARTED: 'ACTIVE' },
  PAUSE: { ACTIVE: 'PAUSED' },
  RESUME: { PAUSED: 'ACTIVE' },
  COMPLETE: { ACTIVE: 'COMPLETED', PAUSED: 'COMPLETED' },
  ABANDON: { ACTIVE: 'ABANDONED', PAUSED: 'ABANDONED' },
  TERMINATE: { ACTIVE: 'TERMINATED', PAUSED: 'TERMINATED' },
};

/** The status after `transition`, or null when the move is not allowed from `status`. */
export function nextStatus(
  status: SessionStatus,
  transition: SessionTransition,
): SessionStatus | null {
  return TRANSITIONS[transition][status] ?? null;
}

// ---------------------------------------------------------------------------------------------
// Timing
// ---------------------------------------------------------------------------------------------

/** Interview time used so far: banked seconds plus the current ACTIVE stretch (if any). */
export function liveElapsedSeconds(
  session: { elapsedSeconds: number; activeSince: Date | null },
  now: Date,
): number {
  if (!session.activeSince) return session.elapsedSeconds;
  const running = Math.floor((now.getTime() - session.activeSince.getTime()) / 1000);
  return session.elapsedSeconds + Math.max(0, running);
}

export interface InactivityCatchUp {
  /** When the session should have been paused (ACTIVE sessions only). */
  pausedAt?: Date;
  /** When the session should have been abandoned. */
  abandonedAt?: Date;
  /** Banked interview time after the catch-up (the clock stops at `pausedAt`). */
  elapsedSeconds: number;
}

/**
 * Applies the inactivity rules that should already have fired (pause after
 * `pauseAfterInactiveSeconds`, abandon after `abandonAfterInactiveSeconds`, both measured from
 * the last activity), as of their due times rather than `now`, so time the candidate was away is
 * not charged to the interview. Returns null when nothing is due. The S7 timer applies the same
 * rules on a schedule; this covers a candidate returning before (or without) it.
 */
export function catchUpInactivity(
  session: {
    status: SessionStatus;
    elapsedSeconds: number;
    activeSince: Date | null;
    lastActivityAt: Date | null;
  },
  now: Date,
  config: OrchestratorConfig = DEFAULT_ORCHESTRATOR_CONFIG,
): InactivityCatchUp | null {
  if (!session.lastActivityAt) return null;
  if (session.status !== 'ACTIVE' && session.status !== 'PAUSED') return null;
  const last = session.lastActivityAt.getTime();
  const due = (seconds: number) =>
    now.getTime() - last >= seconds * 1000 ? new Date(last + seconds * 1000) : null;

  const result: InactivityCatchUp = { elapsedSeconds: session.elapsedSeconds };
  if (session.status === 'ACTIVE') {
    const pausedAt = due(config.pauseAfterInactiveSeconds);
    if (!pausedAt) return null;
    result.pausedAt = pausedAt;
    result.elapsedSeconds = liveElapsedSeconds(session, pausedAt);
  }
  const abandonedAt = due(config.abandonAfterInactiveSeconds);
  if (abandonedAt) result.abandonedAt = abandonedAt;
  return result.pausedAt || result.abandonedAt ? result : null;
}

// ---------------------------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------------------------

export interface TemplateForSession {
  sections: {
    id: string;
    order: number;
    timeBudgetMinutes: number;
    questions: { id: string; order: number }[];
  }[];
}

export interface PlannedQuestion {
  questionId: string;
  sectionId: string;
  /** Position in the whole interview (0-based). */
  index: number;
  /** First question of its section (the interviewer introduces the new topic). */
  opensSection: boolean;
  /** The section's time budget shared evenly by its questions. */
  estimateSeconds: number;
}

export interface SessionPlan {
  durationSeconds: number;
  allowFollowUps: boolean;
  questions: PlannedQuestion[];
}

/** Flattens the template into the ordered list of planned questions. Empty sections are skipped. */
export function buildSessionPlan(
  template: TemplateForSession,
  settings: { durationMinutes: number; allowFollowUps: boolean },
): SessionPlan {
  const questions: PlannedQuestion[] = [];
  const sections = [...template.sections].sort((a, b) => a.order - b.order);
  for (const section of sections) {
    const ordered = [...section.questions].sort((a, b) => a.order - b.order);
    const estimateSeconds =
      ordered.length > 0 ? Math.floor((section.timeBudgetMinutes * 60) / ordered.length) : 0;
    ordered.forEach((question, i) => {
      questions.push({
        questionId: question.id,
        sectionId: section.id,
        index: questions.length,
        opensSection: i === 0,
        estimateSeconds,
      });
    });
  }
  return {
    durationSeconds: settings.durationMinutes * 60,
    allowFollowUps: settings.allowFollowUps,
    questions,
  };
}

// ---------------------------------------------------------------------------------------------
// Turn decisions
// ---------------------------------------------------------------------------------------------

/** What the classifier (`answer-signal`, S3) says about the candidate's latest message. */
export interface AnswerSignal {
  kind: 'ANSWER' | 'CLARIFICATION' | 'OFF_TOPIC' | 'MANIPULATION';
  /** Only meaningful for ANSWER: the answer is thin or leaves something worth probing. */
  needsFollowUp: boolean;
  /** What a follow-up should probe (passed to the interviewer prompt). */
  followUpFocus?: string;
}

export interface TurnState {
  /** The planned question being discussed; null before the first question. */
  currentQuestionId: string | null;
  /** Follow-ups already asked on the current question. */
  followUpsAsked: number;
  /** Re-asks already made on the current question. */
  redirects: number;
  /** Live interview time used (see `liveElapsedSeconds`). */
  elapsedSeconds: number;
}

export type TurnDecision =
  | {
      type: 'ASK_QUESTION';
      questionId: string;
      sectionId: string;
      /** First question of the interview (the interviewer greets the candidate first). */
      first: boolean;
      opensSection: boolean;
    }
  | { type: 'ASK_FOLLOW_UP'; questionId: string; focus?: string }
  | { type: 'REDIRECT'; questionId: string; reason: Exclude<AnswerSignal['kind'], 'ANSWER'> }
  | {
      type: 'WRAP_UP';
      /** CANDIDATE_ENDED comes from the end endpoint (S11), never from the orchestrator. */
      endReason: Extract<SessionEndReason, 'QUESTIONS_EXHAUSTED' | 'TIME_UP' | 'CANDIDATE_ENDED'>;
    };

function askQuestion(question: PlannedQuestion): TurnDecision {
  return {
    type: 'ASK_QUESTION',
    questionId: question.questionId,
    sectionId: question.sectionId,
    first: question.index === 0,
    opensSection: question.opensSection,
  };
}

/** The first turn: greet and ask the first planned question. */
export function decideOpening(plan: SessionPlan): TurnDecision {
  const first = plan.questions[0];
  return first ? askQuestion(first) : { type: 'WRAP_UP', endReason: 'QUESTIONS_EXHAUSTED' };
}

/** Seconds the not-yet-asked planned questions are expected to need. */
function reservedForRemaining(plan: SessionPlan, currentIndex: number): number {
  return plan.questions
    .slice(currentIndex + 1)
    .reduce((total, question) => total + question.estimateSeconds, 0);
}

/**
 * The next turn after a candidate message. Order of rules:
 * 1. Time nearly up (≤ wrap-up reserve) → wrap up.
 * 2. Not an answer and re-asks left → redirect to the same question.
 * 3. Answer needs probing, follow-ups allowed and left, and the slack beyond the time the remaining
 *    planned questions need covers a follow-up → follow-up. Planned questions always win over
 *    follow-ups, so every candidate gets the same questions (fairness).
 * 4. Otherwise the next planned question, unless none is left or too little time remains for one.
 */
export function decideAfterAnswer(
  plan: SessionPlan,
  state: TurnState,
  signal: AnswerSignal,
  config: OrchestratorConfig = DEFAULT_ORCHESTRATOR_CONFIG,
): TurnDecision {
  const current = plan.questions.find((q) => q.questionId === state.currentQuestionId);
  if (!current) {
    throw new Error('decideAfterAnswer: the current question is not part of the plan');
  }

  const usable = plan.durationSeconds - state.elapsedSeconds - config.wrapUpReserveSeconds;
  if (usable <= 0) return { type: 'WRAP_UP', endReason: 'TIME_UP' };

  if (signal.kind !== 'ANSWER') {
    if (state.redirects < config.maxRedirectsPerQuestion) {
      return { type: 'REDIRECT', questionId: current.questionId, reason: signal.kind };
    }
  } else if (
    signal.needsFollowUp &&
    plan.allowFollowUps &&
    state.followUpsAsked < config.maxFollowUpsPerQuestion &&
    usable - reservedForRemaining(plan, current.index) >= config.followUpSeconds
  ) {
    return {
      type: 'ASK_FOLLOW_UP',
      questionId: current.questionId,
      ...(signal.followUpFocus ? { focus: signal.followUpFocus } : {}),
    };
  }

  const next = plan.questions[current.index + 1];
  if (!next) return { type: 'WRAP_UP', endReason: 'QUESTIONS_EXHAUSTED' };
  if (usable < config.minQuestionSeconds) return { type: 'WRAP_UP', endReason: 'TIME_UP' };
  return askQuestion(next);
}

/**
 * Follow-up and re-ask counts for a question, derived from the transcript: the first interviewer
 * message on a question asks it, later non-follow-up messages on it are re-asks.
 */
export function questionProgress(
  messages: readonly {
    role: SessionMessageRole;
    templateQuestionId: string | null;
    isFollowUp: boolean;
  }[],
  questionId: string,
): { followUpsAsked: number; redirects: number } {
  let followUpsAsked = 0;
  let asks = 0;
  for (const message of messages) {
    if (message.role !== 'INTERVIEWER' || message.templateQuestionId !== questionId) continue;
    if (message.isFollowUp) followUpsAsked += 1;
    else asks += 1;
  }
  return { followUpsAsked, redirects: Math.max(0, asks - 1) };
}

// ---------------------------------------------------------------------------------------------
// Timers (run on a schedule by S7, and on every request)
// ---------------------------------------------------------------------------------------------

export interface TimerInput {
  status: SessionStatus;
  durationSeconds: number;
  /** Live interview time used. */
  elapsedSeconds: number;
  /** Last candidate activity (or the last interviewer reply, whichever is later). */
  lastActivityAt: Date;
  now: Date;
  /** `minutesLeft` of the time warnings already sent. */
  warningsSent: readonly number[];
}

export type TimerAction =
  | { type: 'TIME_UP' }
  | { type: 'PAUSE' }
  | { type: 'ABANDON' }
  | { type: 'TIME_WARNING'; minutesLeft: number };

/**
 * At most one action per check, by priority: time up › inactivity › time warning. Callers check
 * again after applying it. A warning is due when the remaining time has dropped to its threshold
 * and no warning for the same or a smaller threshold was sent (so after a long pause only the most
 * urgent one is shown). Thresholds not shorter than the whole interview are ignored.
 */
export function checkTimers(
  input: TimerInput,
  config: OrchestratorConfig = DEFAULT_ORCHESTRATOR_CONFIG,
): TimerAction | null {
  const inactiveSeconds = Math.floor((input.now.getTime() - input.lastActivityAt.getTime()) / 1000);

  if (input.status === 'PAUSED') {
    return inactiveSeconds >= config.abandonAfterInactiveSeconds ? { type: 'ABANDON' } : null;
  }
  if (input.status !== 'ACTIVE') return null;

  if (input.elapsedSeconds >= input.durationSeconds + config.timeUpGraceSeconds) {
    return { type: 'TIME_UP' };
  }
  if (inactiveSeconds >= config.pauseAfterInactiveSeconds) return { type: 'PAUSE' };

  const remaining = input.durationSeconds - input.elapsedSeconds;
  const due = config.timeWarningMinutes
    .filter((minutes) => minutes * 60 < input.durationSeconds && remaining <= minutes * 60)
    .filter((minutes) => !input.warningsSent.some((sent) => sent <= minutes));
  if (due.length === 0) return null;
  return { type: 'TIME_WARNING', minutesLeft: Math.min(...due) };
}
