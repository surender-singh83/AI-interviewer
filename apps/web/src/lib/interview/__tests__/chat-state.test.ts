import type { SessionState } from '@aiinterviewer/shared';
import { describe, expect, it } from 'vitest';

import {
  answerWasStored,
  canAnswer,
  canEnd,
  chatLines,
  chatReducer,
  holdsInterview,
  initialChatState,
  needsReply,
  type ChatAction,
  type ChatState,
} from '../chat-state';

// F09-S10 — the candidate chat's client state.

function session(overrides: Partial<SessionState> = {}): SessionState {
  return {
    id: '6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f',
    status: 'ACTIVE',
    endReason: null,
    startedAt: '2026-12-14T10:00:00.000Z',
    endedAt: null,
    turn: 'INTERVIEWER',
    progress: {
      questionNumber: 1,
      questionCount: 3,
      sectionNumber: 1,
      sectionCount: 2,
      sectionTitle: 'Section 1',
    },
    timer: {
      durationSeconds: 1800,
      elapsedSeconds: 0,
      remainingSeconds: 1800,
      running: true,
      serverNow: '2026-12-14T10:00:00.000Z',
    },
    messages: [],
    openElsewhere: false,
    ...overrides,
  };
}

const message = (seq: number, role: 'INTERVIEWER' | 'CANDIDATE', content: string) => ({
  seq,
  role,
  content,
  createdAt: '2026-12-14T10:00:00.000Z',
});

const run = (...actions: ChatAction[]) => actions.reduce(chatReducer, initialChatState);
const loaded = (s: SessionState) => run({ type: 'SESSION_LOADED', session: s, at: 1_000 });

describe('chatReducer', () => {
  it('starts loading and becomes ready with the server state', () => {
    expect(initialChatState.loading).toBe(true);
    const s = loaded(session());
    expect(s).toMatchObject({ loading: false, error: null });
    expect(s.session?.status).toBe('ACTIVE');
  });

  it('streams a reply into a draft, then replaces it with the saved transcript', () => {
    let s = chatReducer(loaded(session()), { type: 'REPLY_STARTED' });
    s = chatReducer(s, { type: 'REPLY_TEXT', text: 'Hel' });
    s = chatReducer(s, { type: 'REPLY_TEXT', text: 'lo' });
    expect(s).toMatchObject({ streaming: true, draft: 'Hello' });

    const saved = session({ turn: 'CANDIDATE', messages: [message(1, 'INTERVIEWER', 'Hello')] });
    s = chatReducer(s, { type: 'REPLY_DONE', session: saved, at: 2_000 });
    expect(s).toMatchObject({ streaming: false, draft: '', session: saved });
  });

  it('drops the streamed draft when the reply fails (it was never saved)', () => {
    const s = run(
      { type: 'SESSION_LOADED', session: session(), at: 1_000 },
      { type: 'REPLY_STARTED' },
      { type: 'REPLY_TEXT', text: 'Partial reply' },
      { type: 'REPLY_FAILED', error: { kind: 'reply', message: 'Please try again.' } },
    );
    expect(s).toMatchObject({ streaming: false, draft: '', error: { kind: 'reply' } });
    expect(chatLines(s)).toEqual([]);
  });

  it('ignores text arriving after the stream stopped', () => {
    const s = run(
      { type: 'SESSION_LOADED', session: session(), at: 1_000 },
      { type: 'REPLY_STARTED' },
      { type: 'REPLY_CANCELLED' },
      { type: 'REPLY_TEXT', text: 'late' },
    );
    expect(s.draft).toBe('');
  });

  it('shows an answer at once and keeps it only when saved', () => {
    const asking = session({ turn: 'CANDIDATE', messages: [message(1, 'INTERVIEWER', 'Q1?')] });
    let s = chatReducer(loaded(asking), { type: 'ANSWER_SENT', content: 'My answer' });
    expect(chatLines(s).at(-1)).toEqual({
      key: 'sending',
      role: 'CANDIDATE',
      content: 'My answer',
      pending: true,
    });
    s = chatReducer(s, {
      type: 'ANSWER_FAILED',
      error: { kind: 'answer', message: 'Could not reach the server.' },
    });
    expect(chatLines(s).map((l) => l.content)).toEqual(['Q1?']);
    expect(s.error?.kind).toBe('answer');
  });

  it('a new start clears the error', () => {
    const s = run(
      { type: 'START_FAILED', error: { kind: 'start', message: 'Down' } },
      { type: 'START_REQUESTED' },
    );
    expect(s).toMatchObject({ loading: true, error: null });
  });
});

describe('selectors', () => {
  type Expected = { reply: boolean; answer: boolean; hold: boolean; end: boolean };
  const cases: [string, ChatState, Expected][] = [
    [
      'offline, candidate to answer (an answer waits for the connection)',
      chatReducer(loaded(session({ turn: 'CANDIDATE' })), { type: 'CONNECTION_LOST' }),
      { reply: false, answer: true, hold: false, end: false },
    ],
    [
      'offline, interviewer to speak (no reply requested)',
      chatReducer(loaded(session()), { type: 'CONNECTION_LOST' }),
      { reply: false, answer: false, hold: false, end: false },
    ],
    [
      'paused (heartbeat)',
      chatReducer(loaded(session({ turn: 'CANDIDATE' })), { type: 'PAUSE_DETECTED', at: 5_000 }),
      { reply: false, answer: false, hold: false, end: false },
    ],
    [
      'interviewer to speak',
      loaded(session()),
      { reply: true, answer: false, hold: true, end: true },
    ],
    [
      'candidate to answer',
      loaded(session({ turn: 'CANDIDATE' })),
      { reply: false, answer: true, hold: true, end: true },
    ],
    [
      'reply already streaming (ending stops it)',
      chatReducer(loaded(session()), { type: 'REPLY_STARTED' }),
      { reply: false, answer: false, hold: true, end: true },
    ],
    [
      'answer being sent',
      chatReducer(loaded(session({ turn: 'CANDIDATE' })), { type: 'ANSWER_SENT', content: 'x' }),
      { reply: false, answer: false, hold: true, end: false },
    ],
    [
      'reply failed (waits for retry)',
      chatReducer(loaded(session()), {
        type: 'REPLY_FAILED',
        error: { kind: 'reply', message: 'x' },
      }),
      { reply: false, answer: false, hold: true, end: true },
    ],
    [
      'open in another tab',
      loaded(session({ openElsewhere: true, turn: 'CANDIDATE' })),
      { reply: false, answer: false, hold: false, end: false },
    ],
    [
      'finished',
      loaded(session({ status: 'COMPLETED', turn: null })),
      { reply: false, answer: false, hold: false, end: false },
    ],
    [
      'reloading',
      chatReducer(loaded(session({ turn: 'CANDIDATE' })), { type: 'START_REQUESTED' }),
      { reply: false, answer: false, hold: true, end: false },
    ],
    [
      'ending (no new reply is requested)',
      chatReducer(loaded(session()), { type: 'END_REQUESTED' }),
      { reply: false, answer: false, hold: true, end: false },
    ],
  ];

  it.each(cases)('%s', (_name, s, expected) => {
    expect({
      reply: needsReply(s),
      answer: canAnswer(s),
      hold: holdsInterview(s),
      end: canEnd(s),
    }).toEqual(expected);
  });
});

describe('ending the interview (S11)', () => {
  it('stores the final state and when it arrived', () => {
    const ended = session({ status: 'COMPLETED', endReason: 'CANDIDATE_ENDED', turn: null });
    const s = run(
      { type: 'SESSION_LOADED', session: session(), at: 1_000 },
      { type: 'END_REQUESTED' },
      { type: 'END_DONE', session: ended, at: 5_000 },
    );
    expect(s).toMatchObject({ ending: false, syncedAt: 5_000, error: null });
    expect(s.session?.endReason).toBe('CANDIDATE_ENDED');
  });

  it('a failure keeps the interview running and shows the error', () => {
    const s = run(
      { type: 'SESSION_LOADED', session: session({ turn: 'CANDIDATE' }), at: 1_000 },
      { type: 'END_REQUESTED' },
      { type: 'END_FAILED', error: { kind: 'end', message: 'Could not reach the server.' } },
    );
    expect(s).toMatchObject({ ending: false, error: { kind: 'end' } });
    expect(canEnd(s)).toBe(true);
    expect(canAnswer(s)).toBe(true);
  });

  it('every new snapshot moves the timer anchor', () => {
    let s = loaded(session());
    expect(s.syncedAt).toBe(1_000);
    s = chatReducer(s, { type: 'REPLY_STARTED' });
    s = chatReducer(s, { type: 'REPLY_DONE', session: session({ turn: 'CANDIDATE' }), at: 3_000 });
    expect(s.syncedAt).toBe(3_000);
    s = chatReducer(s, { type: 'ANSWER_SENT', content: 'x' });
    s = chatReducer(s, { type: 'ANSWER_SAVED', session: session(), at: 4_000 });
    expect(s.syncedAt).toBe(4_000);
  });
});

describe('chatLines', () => {
  it('lists the transcript, then the answer being sent, then the streaming draft', () => {
    const s: ChatState = {
      ...loaded(
        session({ messages: [message(1, 'INTERVIEWER', 'Q1?'), message(2, 'CANDIDATE', 'A1')] }),
      ),
      sending: 'A2',
      streaming: true,
      draft: 'Thanks',
    };
    expect(chatLines(s).map((l) => [l.key, l.role, l.content, l.pending])).toEqual([
      ['m1', 'INTERVIEWER', 'Q1?', false],
      ['m2', 'CANDIDATE', 'A1', false],
      ['sending', 'CANDIDATE', 'A2', true],
      ['draft', 'INTERVIEWER', 'Thanks', true],
    ]);
  });

  it('shows no empty bubble before the first token', () => {
    const s = chatReducer(loaded(session()), { type: 'REPLY_STARTED' });
    expect(chatLines(s)).toEqual([]);
  });
});

describe('reconnect and pause (S12)', () => {
  it('losing the connection drops a streaming draft; reloading clears offline', () => {
    let s = chatReducer(loaded(session()), { type: 'REPLY_STARTED' });
    s = chatReducer(s, { type: 'REPLY_TEXT', text: 'Half a repl' });
    s = chatReducer(s, { type: 'CONNECTION_LOST' });
    expect(s).toMatchObject({ offline: true, streaming: false, draft: '' });
    s = chatReducer(s, { type: 'SESSION_LOADED', session: session(), at: 9_000 });
    expect(s).toMatchObject({ offline: false, syncedAt: 9_000 });
    expect(needsReply(s)).toBe(true);
  });

  it('an answer being sent stays visible while offline', () => {
    let s = loaded(session({ turn: 'CANDIDATE', messages: [message(1, 'INTERVIEWER', 'Q1?')] }));
    s = chatReducer(s, { type: 'ANSWER_SENT', content: 'My answer' });
    s = chatReducer(s, { type: 'CONNECTION_LOST' });
    expect(chatLines(s).at(-1)).toMatchObject({ content: 'My answer', pending: true });
  });

  it('a failed resend keeps no error (the text stays in the box)', () => {
    let s = chatReducer(loaded(session({ turn: 'CANDIDATE' })), {
      type: 'ANSWER_SENT',
      content: 'x',
    });
    s = chatReducer(s, { type: 'ANSWER_FAILED', error: null });
    expect(s).toMatchObject({ sending: null, error: null });
  });

  it('a detected pause freezes the countdown where it was', () => {
    // Loaded at t=1 s with 1800 s left; paused seen at t=61 s → 1740 s left, clock stopped.
    const s = chatReducer(loaded(session()), { type: 'PAUSE_DETECTED', at: 61_000 });
    expect(s.session).toMatchObject({
      status: 'PAUSED',
      timer: { running: false, remainingSeconds: 1740, elapsedSeconds: 60 },
    });
    expect(s.syncedAt).toBe(61_000);
  });

  it('a pause is ignored unless the interview is active', () => {
    const done = loaded(session({ status: 'COMPLETED', turn: null }));
    expect(chatReducer(done, { type: 'PAUSE_DETECTED', at: 5_000 })).toBe(done);
  });
});

describe('answerWasStored', () => {
  const asked = [message(1, 'INTERVIEWER', 'Q1?')];
  it('true when the answer is the latest message (server trims it)', () => {
    const s = session({ messages: [...asked, message(2, 'CANDIDATE', 'My answer')] });
    expect(answerWasStored(s, '  My answer \n')).toBe(true);
  });

  it('false when it is not there, or an older identical answer was already replied to', () => {
    expect(answerWasStored(session({ messages: asked }), 'My answer')).toBe(false);
    const replied = session({
      messages: [...asked, message(2, 'CANDIDATE', 'My answer'), message(3, 'INTERVIEWER', 'Q2?')],
    });
    expect(answerWasStored(replied, 'My answer')).toBe(false);
  });
});
