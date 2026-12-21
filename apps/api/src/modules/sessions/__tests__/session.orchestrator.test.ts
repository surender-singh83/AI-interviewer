import { describe, expect, it } from 'vitest';

import { SESSION_STATUSES, type SessionStatus } from '@aiinterviewer/shared';

import {
  buildSessionPlan,
  catchUpInactivity,
  checkTimers,
  decideAfterAnswer,
  decideOpening,
  DEFAULT_ORCHESTRATOR_CONFIG as CONFIG,
  liveElapsedSeconds,
  nextStatus,
  orchestratorConfigFrom,
  questionProgress,
  type AnswerSignal,
  type SessionPlan,
  type SessionTransition,
  type TimerInput,
  type TurnState,
} from '../session.orchestrator';

// F09-S2 — orchestrator: pure flow control, no LLM or database.

/**
 * 30-minute interview: intro (3 min, 1 question), backend (16 min, 2 questions → 8 min each),
 * behavioural (8 min, 2 questions → 4 min each). Sections and questions are given out of order
 * to prove the plan sorts them.
 */
function demoPlan(overrides: { durationMinutes?: number; allowFollowUps?: boolean } = {}) {
  return buildSessionPlan(
    {
      sections: [
        {
          id: 'sec-behaviour',
          order: 3,
          timeBudgetMinutes: 8,
          questions: [
            { id: 'q5', order: 2 },
            { id: 'q4', order: 1 },
          ],
        },
        { id: 'sec-intro', order: 1, timeBudgetMinutes: 3, questions: [{ id: 'q1', order: 1 }] },
        { id: 'sec-empty', order: 2, timeBudgetMinutes: 0, questions: [] },
        {
          id: 'sec-backend',
          order: 2,
          timeBudgetMinutes: 16,
          questions: [
            { id: 'q2', order: 1 },
            { id: 'q3', order: 2 },
          ],
        },
      ],
    },
    {
      durationMinutes: overrides.durationMinutes ?? 30,
      allowFollowUps: overrides.allowFollowUps ?? true,
    },
  );
}

const answer = (needsFollowUp = false, followUpFocus?: string): AnswerSignal => ({
  kind: 'ANSWER',
  needsFollowUp,
  ...(followUpFocus ? { followUpFocus } : {}),
});

function state(overrides: Partial<TurnState> = {}): TurnState {
  return {
    currentQuestionId: 'q1',
    followUpsAsked: 0,
    redirects: 0,
    elapsedSeconds: 0,
    ...overrides,
  };
}

const minutes = (m: number) => m * 60;

describe('nextStatus (state machine)', () => {
  const allowed: [SessionStatus, SessionTransition, SessionStatus][] = [
    ['NOT_STARTED', 'START', 'ACTIVE'],
    ['ACTIVE', 'PAUSE', 'PAUSED'],
    ['PAUSED', 'RESUME', 'ACTIVE'],
    ['ACTIVE', 'COMPLETE', 'COMPLETED'],
    ['PAUSED', 'COMPLETE', 'COMPLETED'],
    ['ACTIVE', 'ABANDON', 'ABANDONED'],
    ['PAUSED', 'ABANDON', 'ABANDONED'],
    ['ACTIVE', 'TERMINATE', 'TERMINATED'],
    ['PAUSED', 'TERMINATE', 'TERMINATED'],
  ];

  it.each(allowed)('%s --%s--> %s', (from, transition, to) => {
    expect(nextStatus(from, transition)).toBe(to);
  });

  const transitions: SessionTransition[] = [
    'START',
    'PAUSE',
    'RESUME',
    'COMPLETE',
    'ABANDON',
    'TERMINATE',
  ];
  const refused = SESSION_STATUSES.flatMap((from) =>
    transitions
      .filter((t) => !allowed.some(([f, at]) => f === from && at === t))
      .map((t) => [from, t] as const),
  );

  it.each(refused)('refuses %s --%s-->', (from, transition) => {
    expect(nextStatus(from, transition)).toBeNull();
  });

  it('covers every status × transition pair', () => {
    expect(allowed.length + refused.length).toBe(SESSION_STATUSES.length * transitions.length);
  });

  it.each(['COMPLETED', 'ABANDONED', 'TERMINATED'] as const)('%s is final', (status) => {
    expect(transitions.map((t) => nextStatus(status, t))).toEqual(transitions.map(() => null));
  });
});

describe('liveElapsedSeconds', () => {
  const now = new Date('2026-11-25T10:00:00Z');

  it('returns the banked time when not running', () => {
    expect(liveElapsedSeconds({ elapsedSeconds: 125, activeSince: null }, now)).toBe(125);
  });

  it('adds the current ACTIVE stretch, in whole seconds', () => {
    const activeSince = new Date(now.getTime() - 90_700);
    expect(liveElapsedSeconds({ elapsedSeconds: 60, activeSince }, now)).toBe(150);
  });

  it('never goes backwards on clock skew', () => {
    const activeSince = new Date(now.getTime() + 5_000);
    expect(liveElapsedSeconds({ elapsedSeconds: 60, activeSince }, now)).toBe(60);
  });
});

describe('buildSessionPlan', () => {
  it('orders sections and questions and skips empty sections', () => {
    const plan = demoPlan();
    expect(plan.questions.map((q) => q.questionId)).toEqual(['q1', 'q2', 'q3', 'q4', 'q5']);
    expect(plan.questions.map((q) => q.index)).toEqual([0, 1, 2, 3, 4]);
    expect(plan.questions.map((q) => q.opensSection)).toEqual([true, true, false, true, false]);
    expect(plan.questions.map((q) => q.sectionId)).toEqual([
      'sec-intro',
      'sec-backend',
      'sec-backend',
      'sec-behaviour',
      'sec-behaviour',
    ]);
  });

  it('shares each section budget evenly between its questions', () => {
    expect(demoPlan().questions.map((q) => q.estimateSeconds)).toEqual([180, 480, 480, 240, 240]);
  });

  it('rounds estimates down', () => {
    const plan = buildSessionPlan(
      {
        sections: [
          {
            id: 's',
            order: 1,
            timeBudgetMinutes: 1,
            questions: [1, 2, 3, 4, 5, 6, 7].map((n) => ({ id: `q${n}`, order: n })),
          },
        ],
      },
      { durationMinutes: 10, allowFollowUps: true },
    );
    expect(plan.questions[0]!.estimateSeconds).toBe(8);
  });

  it('carries duration (in seconds) and the follow-up setting', () => {
    expect(demoPlan({ durationMinutes: 45, allowFollowUps: false })).toMatchObject({
      durationSeconds: 2700,
      allowFollowUps: false,
    });
  });

  it('returns no questions for an empty template', () => {
    expect(
      buildSessionPlan({ sections: [] }, { durationMinutes: 30, allowFollowUps: true }).questions,
    ).toEqual([]);
  });
});

describe('decideOpening', () => {
  it('asks the first planned question, marked first and opening its section', () => {
    expect(decideOpening(demoPlan())).toEqual({
      type: 'ASK_QUESTION',
      questionId: 'q1',
      sectionId: 'sec-intro',
      first: true,
      opensSection: true,
    });
  });

  it('wraps up straight away when the plan has no questions', () => {
    const empty: SessionPlan = { durationSeconds: 1800, allowFollowUps: true, questions: [] };
    expect(decideOpening(empty)).toEqual({ type: 'WRAP_UP', endReason: 'QUESTIONS_EXHAUSTED' });
  });
});

describe('decideAfterAnswer: moving through the plan', () => {
  const plan = demoPlan();

  it('moves to the next question in the same section', () => {
    expect(decideAfterAnswer(plan, state({ currentQuestionId: 'q2' }), answer())).toEqual({
      type: 'ASK_QUESTION',
      questionId: 'q3',
      sectionId: 'sec-backend',
      first: false,
      opensSection: false,
    });
  });

  it('opens the next section after its last question', () => {
    expect(decideAfterAnswer(plan, state({ currentQuestionId: 'q3' }), answer())).toMatchObject({
      type: 'ASK_QUESTION',
      questionId: 'q4',
      sectionId: 'sec-behaviour',
      opensSection: true,
    });
  });

  it('wraps up after the last planned question', () => {
    expect(decideAfterAnswer(plan, state({ currentQuestionId: 'q5' }), answer())).toEqual({
      type: 'WRAP_UP',
      endReason: 'QUESTIONS_EXHAUSTED',
    });
  });

  it('walks a whole interview with plain answers: every question once, then wrap-up', () => {
    const asked: string[] = [];
    let decision = decideOpening(plan);
    let elapsed = 0;
    while (decision.type === 'ASK_QUESTION') {
      asked.push(decision.questionId);
      elapsed += 120;
      decision = decideAfterAnswer(
        plan,
        state({ currentQuestionId: decision.questionId, elapsedSeconds: elapsed }),
        answer(),
      );
    }
    expect(asked).toEqual(['q1', 'q2', 'q3', 'q4', 'q5']);
    expect(decision).toEqual({ type: 'WRAP_UP', endReason: 'QUESTIONS_EXHAUSTED' });
  });

  it('throws when the current question is not in the plan (programming error)', () => {
    expect(() => decideAfterAnswer(plan, state({ currentQuestionId: 'nope' }), answer())).toThrow();
    expect(() => decideAfterAnswer(plan, state({ currentQuestionId: null }), answer())).toThrow();
  });
});

describe('decideAfterAnswer: follow-ups', () => {
  const plan = demoPlan();

  it('asks a follow-up with the focus when the answer needs probing', () => {
    expect(
      decideAfterAnswer(
        plan,
        state({ currentQuestionId: 'q2' }),
        answer(true, 'indexing trade-offs'),
      ),
    ).toEqual({
      type: 'ASK_FOLLOW_UP',
      questionId: 'q2',
      focus: 'indexing trade-offs',
    });
  });

  it('omits the focus when the classifier gave none', () => {
    expect(decideAfterAnswer(plan, state({ currentQuestionId: 'q2' }), answer(true))).toEqual({
      type: 'ASK_FOLLOW_UP',
      questionId: 'q2',
    });
  });

  it('does not follow up a complete answer', () => {
    expect(
      decideAfterAnswer(plan, state({ currentQuestionId: 'q2' }), answer(false)),
    ).toMatchObject({
      type: 'ASK_QUESTION',
      questionId: 'q3',
    });
  });

  it('allows up to maxFollowUpsPerQuestion, then moves on', () => {
    const below = state({
      currentQuestionId: 'q2',
      followUpsAsked: CONFIG.maxFollowUpsPerQuestion - 1,
    });
    const at = state({ currentQuestionId: 'q2', followUpsAsked: CONFIG.maxFollowUpsPerQuestion });
    expect(decideAfterAnswer(plan, below, answer(true)).type).toBe('ASK_FOLLOW_UP');
    expect(decideAfterAnswer(plan, at, answer(true))).toMatchObject({
      type: 'ASK_QUESTION',
      questionId: 'q3',
    });
  });

  it('never follows up when the job turned follow-ups off', () => {
    const noFollowUps = demoPlan({ allowFollowUps: false });
    expect(
      decideAfterAnswer(noFollowUps, state({ currentQuestionId: 'q2' }), answer(true)),
    ).toMatchObject({
      type: 'ASK_QUESTION',
      questionId: 'q3',
    });
  });

  it('honours a custom follow-up limit (0 = none)', () => {
    const config = { ...CONFIG, maxFollowUpsPerQuestion: 0 };
    expect(
      decideAfterAnswer(plan, state({ currentQuestionId: 'q2' }), answer(true), config).type,
    ).toBe('ASK_QUESTION');
  });

  it('can follow up on the last question when time allows, then wraps up', () => {
    expect(decideAfterAnswer(plan, state({ currentQuestionId: 'q5' }), answer(true)).type).toBe(
      'ASK_FOLLOW_UP',
    );
    expect(
      decideAfterAnswer(plan, state({ currentQuestionId: 'q5', followUpsAsked: 2 }), answer(true)),
    ).toEqual({ type: 'WRAP_UP', endReason: 'QUESTIONS_EXHAUSTED' });
  });

  describe('planned questions win over follow-ups when time is short', () => {
    // At q2 the remaining planned questions (q3, q4, q5) need 480 + 240 + 240 = 960 s.
    // Follow-up needs: duration − elapsed − reserve − 960 ≥ 120 → elapsed ≤ 1800 − 60 − 960 − 120 = 660.
    it('follows up when exactly enough slack is left', () => {
      expect(
        decideAfterAnswer(
          plan,
          state({ currentQuestionId: 'q2', elapsedSeconds: 660 }),
          answer(true),
        ).type,
      ).toBe('ASK_FOLLOW_UP');
    });

    it('skips the follow-up one second later and asks the next planned question', () => {
      expect(
        decideAfterAnswer(
          plan,
          state({ currentQuestionId: 'q2', elapsedSeconds: 661 }),
          answer(true),
        ),
      ).toMatchObject({ type: 'ASK_QUESTION', questionId: 'q3' });
    });

    it('on the last question only the wrap-up reserve is kept back', () => {
      // 1800 − 60 − 0 − 120 = 1620
      expect(
        decideAfterAnswer(
          plan,
          state({ currentQuestionId: 'q5', elapsedSeconds: 1620 }),
          answer(true),
        ).type,
      ).toBe('ASK_FOLLOW_UP');
      expect(
        decideAfterAnswer(
          plan,
          state({ currentQuestionId: 'q5', elapsedSeconds: 1621 }),
          answer(true),
        ),
      ).toEqual({
        type: 'WRAP_UP',
        endReason: 'QUESTIONS_EXHAUSTED',
      });
    });
  });
});

describe('decideAfterAnswer: non-answers', () => {
  const plan = demoPlan();

  it.each(['CLARIFICATION', 'OFF_TOPIC', 'MANIPULATION'] as const)(
    '%s → re-ask the same question once',
    (kind) => {
      expect(
        decideAfterAnswer(plan, state({ currentQuestionId: 'q2' }), { kind, needsFollowUp: false }),
      ).toEqual({ type: 'REDIRECT', questionId: 'q2', reason: kind });
    },
  );

  it.each(['CLARIFICATION', 'OFF_TOPIC', 'MANIPULATION'] as const)(
    '%s after the re-ask limit → move on to the next question',
    (kind) => {
      expect(
        decideAfterAnswer(
          plan,
          state({ currentQuestionId: 'q2', redirects: CONFIG.maxRedirectsPerQuestion }),
          {
            kind,
            needsFollowUp: false,
          },
        ),
      ).toMatchObject({ type: 'ASK_QUESTION', questionId: 'q3' });
    },
  );

  it('a non-answer never triggers a follow-up, even if flagged', () => {
    const decision = decideAfterAnswer(plan, state({ currentQuestionId: 'q2', redirects: 1 }), {
      kind: 'OFF_TOPIC',
      needsFollowUp: true,
    });
    expect(decision.type).toBe('ASK_QUESTION');
  });

  it('a non-answer on the last question after the limit wraps up', () => {
    expect(
      decideAfterAnswer(plan, state({ currentQuestionId: 'q5', redirects: 1 }), {
        kind: 'MANIPULATION',
        needsFollowUp: false,
      }),
    ).toEqual({ type: 'WRAP_UP', endReason: 'QUESTIONS_EXHAUSTED' });
  });

  it('re-asks still happen when follow-ups are off', () => {
    const noFollowUps = demoPlan({ allowFollowUps: false });
    expect(
      decideAfterAnswer(noFollowUps, state({ currentQuestionId: 'q2' }), {
        kind: 'CLARIFICATION',
        needsFollowUp: false,
      }).type,
    ).toBe('REDIRECT');
  });
});

describe('decideAfterAnswer: time', () => {
  const plan = demoPlan();

  it('wraps up (TIME_UP) once only the wrap-up reserve is left, whatever the signal', () => {
    const elapsed = plan.durationSeconds - CONFIG.wrapUpReserveSeconds;
    for (const signal of [
      answer(true),
      answer(false),
      { kind: 'OFF_TOPIC', needsFollowUp: false } as const,
    ]) {
      expect(
        decideAfterAnswer(
          plan,
          state({ currentQuestionId: 'q2', elapsedSeconds: elapsed }),
          signal,
        ),
      ).toEqual({
        type: 'WRAP_UP',
        endReason: 'TIME_UP',
      });
    }
  });

  it('wraps up when already over time', () => {
    expect(
      decideAfterAnswer(plan, state({ currentQuestionId: 'q1', elapsedSeconds: 5000 }), answer()),
    ).toEqual({
      type: 'WRAP_UP',
      endReason: 'TIME_UP',
    });
  });

  it('still re-asks one second before the reserve', () => {
    const elapsed = plan.durationSeconds - CONFIG.wrapUpReserveSeconds - 1;
    expect(
      decideAfterAnswer(plan, state({ currentQuestionId: 'q2', elapsedSeconds: elapsed }), {
        kind: 'CLARIFICATION',
        needsFollowUp: false,
      }).type,
    ).toBe('REDIRECT');
  });

  it('does not start a new question with less than minQuestionSeconds left', () => {
    // usable = 1800 − elapsed − 60; new question needs usable ≥ 90 → elapsed ≤ 1650.
    expect(
      decideAfterAnswer(plan, state({ currentQuestionId: 'q2', elapsedSeconds: 1650 }), answer())
        .type,
    ).toBe('ASK_QUESTION');
    expect(
      decideAfterAnswer(plan, state({ currentQuestionId: 'q2', elapsedSeconds: 1651 }), answer()),
    ).toEqual({
      type: 'WRAP_UP',
      endReason: 'TIME_UP',
    });
  });

  it('prefers QUESTIONS_EXHAUSTED over TIME_UP when nothing is left to ask anyway', () => {
    expect(
      decideAfterAnswer(plan, state({ currentQuestionId: 'q5', elapsedSeconds: 1700 }), answer()),
    ).toEqual({
      type: 'WRAP_UP',
      endReason: 'QUESTIONS_EXHAUSTED',
    });
  });

  it('keeps asking planned questions when behind schedule (only follow-ups are cut)', () => {
    // At q2 with 1000 s used the remaining plan (960 s) no longer fits, but there is time for a question.
    expect(
      decideAfterAnswer(
        plan,
        state({ currentQuestionId: 'q2', elapsedSeconds: 1000 }),
        answer(true),
      ),
    ).toMatchObject({
      type: 'ASK_QUESTION',
      questionId: 'q3',
    });
  });
});

describe('questionProgress', () => {
  const ask = (q: string | null, isFollowUp = false) => ({
    role: 'INTERVIEWER' as const,
    templateQuestionId: q,
    isFollowUp,
  });
  const reply = (q: string | null) => ({
    role: 'CANDIDATE' as const,
    templateQuestionId: q,
    isFollowUp: false,
  });

  it('is zero before the question was asked', () => {
    expect(questionProgress([], 'q1')).toEqual({ followUpsAsked: 0, redirects: 0 });
  });

  it('counts follow-ups and re-asks on that question only', () => {
    const transcript = [
      ask(null), // greeting
      ask('q1'),
      reply('q1'),
      ask('q1'), // re-ask
      reply('q1'),
      ask('q1', true),
      reply('q1'),
      ask('q1', true),
      reply('q1'),
      ask('q2'),
      reply('q2'),
      ask('q2', true),
      { role: 'SYSTEM' as const, templateQuestionId: 'q1', isFollowUp: false },
    ];
    expect(questionProgress(transcript, 'q1')).toEqual({ followUpsAsked: 2, redirects: 1 });
    expect(questionProgress(transcript, 'q2')).toEqual({ followUpsAsked: 1, redirects: 0 });
  });
});

describe('checkTimers', () => {
  const now = new Date('2026-11-25T10:00:00Z');
  const ago = (seconds: number) => new Date(now.getTime() - seconds * 1000);

  function timers(overrides: Partial<TimerInput> = {}): TimerInput {
    return {
      status: 'ACTIVE',
      durationSeconds: minutes(30),
      elapsedSeconds: minutes(10),
      lastActivityAt: ago(30),
      now,
      warningsSent: [],
      ...overrides,
    };
  }

  it('does nothing mid-interview with a recently active candidate', () => {
    expect(checkTimers(timers())).toBeNull();
  });

  it.each(['NOT_STARTED', 'COMPLETED', 'ABANDONED', 'TERMINATED'] as const)(
    'ignores %s sessions',
    (status) => {
      expect(
        checkTimers(timers({ status, elapsedSeconds: 99_999, lastActivityAt: ago(99_999) })),
      ).toBeNull();
    },
  );

  describe('time up', () => {
    it('ends at duration + grace, not before', () => {
      const end = minutes(30) + CONFIG.timeUpGraceSeconds;
      expect(checkTimers(timers({ elapsedSeconds: end - 1, warningsSent: [5, 1] }))).toBeNull();
      expect(checkTimers(timers({ elapsedSeconds: end }))).toEqual({ type: 'TIME_UP' });
    });

    it('takes priority over inactivity and warnings', () => {
      expect(checkTimers(timers({ elapsedSeconds: 99_999, lastActivityAt: ago(99_999) }))).toEqual({
        type: 'TIME_UP',
      });
    });

    it('does not fire while PAUSED (the clock is stopped)', () => {
      expect(checkTimers(timers({ status: 'PAUSED', elapsedSeconds: 99_999 }))).toBeNull();
    });
  });

  describe('inactivity', () => {
    it('pauses an ACTIVE session after pauseAfterInactiveSeconds', () => {
      expect(
        checkTimers(timers({ lastActivityAt: ago(CONFIG.pauseAfterInactiveSeconds - 1) })),
      ).toBeNull();
      expect(
        checkTimers(timers({ lastActivityAt: ago(CONFIG.pauseAfterInactiveSeconds) })),
      ).toEqual({ type: 'PAUSE' });
    });

    it('pausing wins over a due warning', () => {
      expect(
        checkTimers(
          timers({
            elapsedSeconds: minutes(26),
            lastActivityAt: ago(CONFIG.pauseAfterInactiveSeconds),
          }),
        ),
      ).toEqual({ type: 'PAUSE' });
    });

    it('abandons a PAUSED session after abandonAfterInactiveSeconds', () => {
      expect(
        checkTimers(
          timers({ status: 'PAUSED', lastActivityAt: ago(CONFIG.abandonAfterInactiveSeconds - 1) }),
        ),
      ).toBeNull();
      expect(
        checkTimers(
          timers({ status: 'PAUSED', lastActivityAt: ago(CONFIG.abandonAfterInactiveSeconds) }),
        ),
      ).toEqual({
        type: 'ABANDON',
      });
    });

    it('never abandons an ACTIVE session directly (it is paused first)', () => {
      expect(
        checkTimers(timers({ lastActivityAt: ago(CONFIG.abandonAfterInactiveSeconds * 2) })),
      ).toEqual({ type: 'PAUSE' });
    });
  });

  describe('time warnings', () => {
    it('warns at 5 minutes left, not before', () => {
      expect(checkTimers(timers({ elapsedSeconds: minutes(25) - 1 }))).toBeNull();
      expect(checkTimers(timers({ elapsedSeconds: minutes(25) }))).toEqual({
        type: 'TIME_WARNING',
        minutesLeft: 5,
      });
    });

    it('does not repeat a sent warning', () => {
      expect(checkTimers(timers({ elapsedSeconds: minutes(27), warningsSent: [5] }))).toBeNull();
    });

    it('warns again at 1 minute left', () => {
      expect(checkTimers(timers({ elapsedSeconds: minutes(29), warningsSent: [5] }))).toEqual({
        type: 'TIME_WARNING',
        minutesLeft: 1,
      });
      expect(checkTimers(timers({ elapsedSeconds: minutes(29), warningsSent: [5, 1] }))).toBeNull();
    });

    it('sends only the most urgent warning when several are due at once', () => {
      expect(checkTimers(timers({ elapsedSeconds: minutes(29) + 30 }))).toEqual({
        type: 'TIME_WARNING',
        minutesLeft: 1,
      });
      // …and the skipped 5-minute warning is not sent afterwards.
      expect(
        checkTimers(timers({ elapsedSeconds: minutes(29) + 40, warningsSent: [1] })),
      ).toBeNull();
    });

    it('still warns during the grace period', () => {
      expect(checkTimers(timers({ elapsedSeconds: minutes(30) + 10, warningsSent: [5] }))).toEqual({
        type: 'TIME_WARNING',
        minutesLeft: 1,
      });
    });

    it('skips thresholds that are not shorter than the interview', () => {
      const short = { durationSeconds: minutes(5) };
      expect(checkTimers(timers({ ...short, elapsedSeconds: 0 }))).toBeNull();
      expect(checkTimers(timers({ ...short, elapsedSeconds: minutes(4) }))).toEqual({
        type: 'TIME_WARNING',
        minutesLeft: 1,
      });
    });

    it('uses custom thresholds', () => {
      const config = { ...CONFIG, timeWarningMinutes: [10] };
      expect(checkTimers(timers({ elapsedSeconds: minutes(20) }), config)).toEqual({
        type: 'TIME_WARNING',
        minutesLeft: 10,
      });
      expect(checkTimers(timers({ elapsedSeconds: minutes(29) }), config)).toEqual({
        type: 'TIME_WARNING',
        minutesLeft: 10,
      });
    });

    it('none when warnings are disabled', () => {
      expect(
        checkTimers(timers({ elapsedSeconds: minutes(29) }), { ...CONFIG, timeWarningMinutes: [] }),
      ).toBeNull();
    });
  });
});

describe('catchUpInactivity', () => {
  const now = new Date('2026-11-25T12:00:00Z');
  const ago = (seconds: number) => new Date(now.getTime() - seconds * 1000);
  const pauseAfter = CONFIG.pauseAfterInactiveSeconds;
  const abandonAfter = CONFIG.abandonAfterInactiveSeconds;

  it('does nothing for a recently active session', () => {
    expect(
      catchUpInactivity(
        {
          status: 'ACTIVE',
          elapsedSeconds: 0,
          activeSince: ago(60),
          lastActivityAt: ago(pauseAfter - 1),
        },
        now,
      ),
    ).toBeNull();
  });

  it('pauses an ACTIVE session as of when it should have paused (away time not charged)', () => {
    // Active since 20 min ago with 100 s banked; last activity 15 min ago → paused 5 min ago.
    const result = catchUpInactivity(
      {
        status: 'ACTIVE',
        elapsedSeconds: 100,
        activeSince: ago(20 * 60),
        lastActivityAt: ago(15 * 60),
      },
      now,
    );
    expect(result).toEqual({
      pausedAt: ago(15 * 60 - pauseAfter),
      elapsedSeconds: 100 + 20 * 60 - (15 * 60 - pauseAfter),
    });
  });

  it('pauses and abandons an ACTIVE session left far longer than the abandon timeout', () => {
    const result = catchUpInactivity(
      {
        status: 'ACTIVE',
        elapsedSeconds: 0,
        activeSince: ago(5 * 3600),
        lastActivityAt: ago(4 * 3600),
      },
      now,
    );
    expect(result).toEqual({
      pausedAt: ago(4 * 3600 - pauseAfter),
      abandonedAt: ago(4 * 3600 - abandonAfter),
      elapsedSeconds: 3600 + pauseAfter,
    });
  });

  it('abandons a PAUSED session after the abandon timeout, keeping its banked time', () => {
    expect(
      catchUpInactivity(
        {
          status: 'PAUSED',
          elapsedSeconds: 500,
          activeSince: null,
          lastActivityAt: ago(abandonAfter),
        },
        now,
      ),
    ).toEqual({ abandonedAt: now, elapsedSeconds: 500 });
    expect(
      catchUpInactivity(
        {
          status: 'PAUSED',
          elapsedSeconds: 500,
          activeSince: null,
          lastActivityAt: ago(abandonAfter - 1),
        },
        now,
      ),
    ).toBeNull();
  });

  it.each(['NOT_STARTED', 'COMPLETED', 'ABANDONED', 'TERMINATED'] as const)(
    'ignores %s',
    (status) => {
      expect(
        catchUpInactivity(
          { status, elapsedSeconds: 0, activeSince: null, lastActivityAt: ago(99_999) },
          now,
        ),
      ).toBeNull();
    },
  );

  it('ignores sessions without recorded activity', () => {
    expect(
      catchUpInactivity(
        { status: 'ACTIVE', elapsedSeconds: 0, activeSince: ago(99_999), lastActivityAt: null },
        now,
      ),
    ).toBeNull();
  });
});

describe('orchestratorConfigFrom (S7: env-configurable rules)', () => {
  it('overrides the timing rules and follow-up cap, keeps the other defaults', () => {
    const config = orchestratorConfigFrom({
      pauseAfterInactiveSeconds: 300,
      abandonAfterInactiveSeconds: 900,
      timeWarningMinutes: [10, 2],
      timeUpGraceSeconds: 0,
      maxFollowUpsPerQuestion: 1,
    });
    expect(config).toEqual({
      ...CONFIG,
      pauseAfterInactiveSeconds: 300,
      abandonAfterInactiveSeconds: 900,
      timeWarningMinutes: [10, 2],
      timeUpGraceSeconds: 0,
      maxFollowUpsPerQuestion: 1,
    });
  });

  it('feeds checkTimers: a zero grace ends the interview exactly at its duration', () => {
    const config = orchestratorConfigFrom({
      pauseAfterInactiveSeconds: 600,
      abandonAfterInactiveSeconds: 1_800,
      timeWarningMinutes: [],
      timeUpGraceSeconds: 0,
      maxFollowUpsPerQuestion: 2,
    });
    const now = new Date('2026-01-01T10:00:00Z');
    const input = {
      status: 'ACTIVE' as const,
      durationSeconds: 600,
      lastActivityAt: now,
      now,
      warningsSent: [],
    };
    expect(checkTimers({ ...input, elapsedSeconds: 599 }, config)).toBeNull();
    expect(checkTimers({ ...input, elapsedSeconds: 600 }, config)).toEqual({ type: 'TIME_UP' });
  });
});
