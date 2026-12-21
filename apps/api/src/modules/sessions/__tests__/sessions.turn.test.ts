import { describe, expect, it } from 'vitest';

import { buildSessionPlan, type TurnDecision } from '../session.orchestrator';
import type { SessionRow, TemplatePlanRow, TurnContext } from '../sessions.repository';
import {
  CLASSIFIER_WINDOW,
  classifierExchange,
  classifierInput,
  FALLBACK_SIGNAL,
  findQuestion,
  interviewerInput,
  replyRecord,
  toAnswerSignal,
} from '../sessions.turn';

// F09-S5 — pure glue between orchestrator, prompts and storage.

const question = (id: string, order: number) => ({
  id,
  order,
  text: `Question ${id}?`,
  intent: `Intent ${id}`,
  expectedSignals: [`Signal ${id}`],
  followUpHints: [`Hint ${id}`],
});

const template: TemplatePlanRow = {
  id: 'tpl',
  sections: [
    {
      id: 's1',
      order: 1,
      title: 'Intro',
      skillName: null,
      timeBudgetMinutes: 5,
      questions: [question('q1', 1)],
    },
    {
      id: 's2',
      order: 2,
      title: 'PostgreSQL',
      skillName: 'PostgreSQL',
      timeBudgetMinutes: 20,
      questions: [question('q2', 1), question('q3', 2)],
    },
  ],
};
const plan = buildSessionPlan(template, { durationMinutes: 30, allowFollowUps: true });
const context: TurnContext = {
  jobTitle: 'Backend Engineer',
  seniority: 'SENIOR',
  language: 'de',
  resumeText: 'Demo resume',
};

type Message = SessionRow['messages'][number];
let seq = 0;
const msg = (
  role: Message['role'],
  content: string,
  templateQuestionId: string | null,
  isFollowUp = false,
): Message => ({
  seq: ++seq,
  role,
  content,
  createdAt: new Date('2026-11-26T10:00:00Z'),
  templateQuestionId,
  isFollowUp,
});

describe('findQuestion', () => {
  it('finds a question with its section', () => {
    expect(findQuestion(template, 'q3')).toMatchObject({
      section: { id: 's2' },
      question: { id: 'q3' },
    });
  });
  it('returns null for unknown or missing ids', () => {
    expect(findQuestion(template, 'nope')).toBeNull();
    expect(findQuestion(template, null)).toBeNull();
  });
});

describe('toAnswerSignal', () => {
  it('passes an answer needing a follow-up through with its focus', () => {
    expect(
      toAnswerSignal({ kind: 'ANSWER', needsFollowUp: true, followUpFocus: 'metrics' }),
    ).toEqual({
      kind: 'ANSWER',
      needsFollowUp: true,
      followUpFocus: 'metrics',
    });
  });
  it('drops a focus when no follow-up is needed, and a null focus', () => {
    expect(toAnswerSignal({ kind: 'ANSWER', needsFollowUp: false, followUpFocus: 'x' })).toEqual({
      kind: 'ANSWER',
      needsFollowUp: false,
    });
    expect(toAnswerSignal({ kind: 'ANSWER', needsFollowUp: true, followUpFocus: null })).toEqual({
      kind: 'ANSWER',
      needsFollowUp: true,
    });
  });
  it.each(['CLARIFICATION', 'OFF_TOPIC', 'MANIPULATION'] as const)(
    '%s never asks for a follow-up',
    (kind) => {
      expect(toAnswerSignal({ kind, needsFollowUp: true, followUpFocus: 'x' })).toEqual({
        kind,
        needsFollowUp: false,
      });
    },
  );
  it('the fallback is a plain answer', () => {
    expect(FALLBACK_SIGNAL).toEqual({ kind: 'ANSWER', needsFollowUp: false });
  });
});

describe('classifierExchange', () => {
  it('keeps only the messages about the given question, ending with the answer', () => {
    const messages = [
      msg('INTERVIEWER', 'Hi. Q1?', 'q1'),
      msg('CANDIDATE', 'A1', 'q1'),
      msg('INTERVIEWER', 'Q2?', 'q2'),
      msg('SYSTEM', 'note', 'q2'),
      msg('CANDIDATE', 'A2', 'q2'),
    ];
    expect(classifierExchange(messages, 'q2')).toEqual([
      { role: 'INTERVIEWER', text: 'Q2?' },
      { role: 'CANDIDATE', text: 'A2' },
    ]);
  });

  it(`keeps the last ${CLASSIFIER_WINDOW} messages`, () => {
    const messages = Array.from({ length: 20 }, (_, i) =>
      msg(i % 2 === 0 ? 'INTERVIEWER' : 'CANDIDATE', `m${i}`, 'q1'),
    );
    const exchange = classifierExchange(messages, 'q1')!;
    expect(exchange).toHaveLength(CLASSIFIER_WINDOW);
    expect(exchange.at(-1)).toEqual({ role: 'CANDIDATE', text: 'm19' });
  });

  it('is null when there is nothing to classify', () => {
    expect(classifierExchange([msg('INTERVIEWER', 'Q1?', 'q1')], 'q1')).toBeNull();
    expect(
      classifierExchange([msg('CANDIDATE', 'A', 'q1'), msg('INTERVIEWER', 'Q', 'q1')], 'q1'),
    ).toBeNull();
    expect(
      classifierExchange([msg('INTERVIEWER', 'Q', 'q1'), msg('CANDIDATE', 'A', 'q1')], null),
    ).toBeNull();
  });
});

describe('classifierInput', () => {
  const exchange = [
    { role: 'INTERVIEWER' as const, text: 'Q2?' },
    { role: 'CANDIDATE' as const, text: 'A2' },
  ];
  it('includes the question with its intent, signals and hints', () => {
    expect(classifierInput(template, context, 'q2', exchange)).toEqual({
      language: 'de',
      question: {
        text: 'Question q2?',
        intent: 'Intent q2',
        expectedSignals: ['Signal q2'],
        followUpHints: ['Hint q2'],
      },
      exchange,
    });
  });
  it('falls back to English for an unknown language, and null for an unknown question', () => {
    expect(
      classifierInput(template, { ...context, language: 'xx' }, 'q2', exchange)?.language,
    ).toBe('en');
    expect(classifierInput(template, context, 'nope', exchange)).toBeNull();
  });
});

describe('interviewerInput', () => {
  const messages = [
    msg('INTERVIEWER', 'Hi. Q1?', 'q1'),
    msg('SYSTEM', 'note', null),
    msg('CANDIDATE', 'A1', 'q1'),
  ];
  const build = (decision: TurnDecision, elapsedSeconds = 0) =>
    interviewerInput({ decision, plan, template, context, messages, elapsedSeconds });

  it('asking a question: targets the next question and its section', () => {
    const input = build(
      { type: 'ASK_QUESTION', questionId: 'q2', sectionId: 's2', first: false, opensSection: true },
      330,
    );
    expect(input).toMatchObject({
      job: { title: 'Backend Engineer', seniority: 'SENIOR' },
      language: 'de',
      durationMinutes: 30,
      questionCount: 3,
      resumeText: 'Demo resume',
      section: { title: 'PostgreSQL', skillName: 'PostgreSQL' },
      question: { text: 'Question q2?', intent: 'Intent q2', followUpHints: ['Hint q2'] },
      decision: { type: 'ASK_QUESTION', first: false, opensSection: true },
      minutesLeft: 24,
    });
  });

  it('never passes expected signals to the interviewer', () => {
    const input = build({ type: 'ASK_FOLLOW_UP', questionId: 'q1' });
    expect(JSON.stringify(input)).not.toContain('Signal q1');
  });

  it('follow-up and redirect target the current question', () => {
    expect(build({ type: 'ASK_FOLLOW_UP', questionId: 'q1', focus: 'metrics' })).toMatchObject({
      section: { title: 'Intro', skillName: null },
      question: { text: 'Question q1?' },
      decision: { type: 'ASK_FOLLOW_UP', focus: 'metrics' },
    });
    expect(build({ type: 'ASK_FOLLOW_UP', questionId: 'q1' }).decision).toEqual({
      type: 'ASK_FOLLOW_UP',
    });
    expect(build({ type: 'REDIRECT', questionId: 'q1', reason: 'OFF_TOPIC' }).decision).toEqual({
      type: 'REDIRECT',
      reason: 'OFF_TOPIC',
    });
  });

  it('wrap-up has no section or question', () => {
    expect(build({ type: 'WRAP_UP', endReason: 'TIME_UP' }, 1790)).toMatchObject({
      section: null,
      question: null,
      decision: { type: 'WRAP_UP', endReason: 'TIME_UP' },
      minutesLeft: 0,
    });
  });

  it('sends the conversation without system notes', () => {
    expect(build({ type: 'ASK_FOLLOW_UP', questionId: 'q1' }).transcript).toEqual([
      { role: 'INTERVIEWER', text: 'Hi. Q1?' },
      { role: 'CANDIDATE', text: 'A1' },
    ]);
  });

  it('never reports negative minutes left', () => {
    expect(build({ type: 'WRAP_UP', endReason: 'TIME_UP' }, 99_999).minutesLeft).toBe(0);
  });

  it('refuses a decision about a question outside the template', () => {
    expect(() => build({ type: 'ASK_FOLLOW_UP', questionId: 'nope' })).toThrow();
  });
});

describe('replyRecord', () => {
  it('asking a question moves the session to it', () => {
    expect(
      replyRecord(
        {
          type: 'ASK_QUESTION',
          questionId: 'q2',
          sectionId: 's2',
          first: false,
          opensSection: true,
        },
        10,
      ),
    ).toEqual({
      templateQuestionId: 'q2',
      isFollowUp: false,
      update: { kind: 'MOVE', currentSectionId: 's2', currentQuestionId: 'q2' },
    });
  });
  it('a follow-up stays on the question and is flagged', () => {
    expect(replyRecord({ type: 'ASK_FOLLOW_UP', questionId: 'q1' }, 10)).toEqual({
      templateQuestionId: 'q1',
      isFollowUp: true,
      update: { kind: 'STAY' },
    });
  });
  it('a re-ask stays on the question and is not a follow-up', () => {
    expect(
      replyRecord({ type: 'REDIRECT', questionId: 'q1', reason: 'CLARIFICATION' }, 10),
    ).toEqual({
      templateQuestionId: 'q1',
      isFollowUp: false,
      update: { kind: 'STAY' },
    });
  });
  it('wrap-up completes the session with the time used', () => {
    expect(replyRecord({ type: 'WRAP_UP', endReason: 'QUESTIONS_EXHAUSTED' }, 1234)).toEqual({
      templateQuestionId: null,
      isFollowUp: false,
      update: { kind: 'COMPLETE', endReason: 'QUESTIONS_EXHAUSTED', elapsedSeconds: 1234 },
    });
  });
});
