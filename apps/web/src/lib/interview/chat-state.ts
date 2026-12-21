import type { SessionMessage, SessionState } from '@aiinterviewer/shared';

import { remainingSeconds } from './timer';

// F09-S10 — state of the candidate's chat, as a pure reducer. The server's `SessionState` is the
// source of truth; on top of it the client tracks the reply being streamed (a draft that is only
// kept once the server has saved it) and the answer being sent. S11 adds ending the interview
// and the client time of each snapshot, from which the timer counts down. S12 adds the lost
// connection (`offline`, while the hook reconnects) and a pause reported by the heartbeat.

/** `retrying`: the reply failed and is retried automatically (S12); not an alarm. */
export type ChatErrorKind = 'start' | 'reply' | 'retrying' | 'answer' | 'end' | 'expired';

export interface ChatError {
  kind: ChatErrorKind;
  message: string;
}

export interface ChatState {
  session: SessionState | null;
  /**
   * Client clock (ms) when `session` arrived. The countdown runs from here, not from the
   * server's `serverNow`, so a wrong clock on the candidate's computer does not matter.
   */
  syncedAt: number;
  /** `POST /session/start` in flight. */
  loading: boolean;
  /** The interviewer's reply is streaming. */
  streaming: boolean;
  /** Text streamed so far; dropped if the reply fails (it was never saved). */
  draft: string;
  /** The answer being sent, shown at once. */
  sending: string | null;
  /** `POST /session/end` in flight (S11). */
  ending: boolean;
  /**
   * S12: the connection was lost and the hook is reconnecting. Nothing new is requested from the
   * server meanwhile; the candidate can keep typing (an answer sent now waits for the connection).
   */
  offline: boolean;
  error: ChatError | null;
}

export type ChatAction =
  | { type: 'START_REQUESTED' }
  | { type: 'SESSION_LOADED'; session: SessionState; at: number }
  | { type: 'START_FAILED'; error: ChatError }
  | { type: 'REPLY_STARTED' }
  | { type: 'REPLY_TEXT'; text: string }
  | { type: 'REPLY_DONE'; session: SessionState; at: number }
  | { type: 'REPLY_FAILED'; error: ChatError }
  | { type: 'REPLY_CANCELLED' }
  | { type: 'ANSWER_SENT'; content: string }
  | { type: 'ANSWER_SAVED'; session: SessionState; at: number }
  | { type: 'ANSWER_FAILED'; error: ChatError | null }
  | { type: 'END_REQUESTED' }
  | { type: 'END_DONE'; session: SessionState; at: number }
  | { type: 'END_FAILED'; error: ChatError }
  | { type: 'CONNECTION_LOST' }
  /** The heartbeat says the server paused the interview for inactivity (S12). */
  | { type: 'PAUSE_DETECTED'; at: number }
  | { type: 'ERROR_DISMISSED' };

export const initialChatState: ChatState = {
  session: null,
  syncedAt: 0,
  loading: true,
  streaming: false,
  draft: '',
  sending: null,
  ending: false,
  offline: false,
  error: null,
};

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case 'START_REQUESTED':
      return { ...state, loading: true, error: null };
    case 'SESSION_LOADED':
      return {
        ...state,
        session: action.session,
        syncedAt: action.at,
        loading: false,
        ending: false,
        offline: false,
        error: null,
      };
    case 'START_FAILED':
      return { ...state, loading: false, offline: false, error: action.error };
    case 'REPLY_STARTED':
      return { ...state, streaming: true, draft: '', error: null };
    case 'REPLY_TEXT':
      return state.streaming ? { ...state, draft: state.draft + action.text } : state;
    case 'REPLY_DONE':
      return {
        ...state,
        streaming: false,
        draft: '',
        session: action.session,
        syncedAt: action.at,
      };
    case 'REPLY_FAILED':
      return { ...state, streaming: false, draft: '', error: action.error };
    case 'REPLY_CANCELLED':
      return { ...state, streaming: false, draft: '' };
    case 'ANSWER_SENT':
      return { ...state, sending: action.content, error: null };
    case 'ANSWER_SAVED':
      return { ...state, sending: null, session: action.session, syncedAt: action.at };
    case 'ANSWER_FAILED':
      return { ...state, sending: null, error: action.error };
    case 'END_REQUESTED':
      return { ...state, ending: true, error: null };
    case 'END_DONE':
      return { ...state, ending: false, session: action.session, syncedAt: action.at };
    case 'END_FAILED':
      return { ...state, ending: false, error: action.error };
    case 'CONNECTION_LOST':
      return { ...state, offline: true, streaming: false, draft: '', error: null };
    case 'PAUSE_DETECTED': {
      const { session } = state;
      if (session?.status !== 'ACTIVE') return state;
      // Freeze the countdown where it is; continuing (start) brings the exact server value.
      const left = remainingSeconds(session.timer, state.syncedAt, action.at);
      return {
        ...state,
        syncedAt: action.at,
        session: {
          ...session,
          status: 'PAUSED',
          timer: {
            ...session.timer,
            running: false,
            remainingSeconds: left,
            elapsedSeconds: Math.max(0, session.timer.durationSeconds - left),
          },
        },
      };
    }
    case 'ERROR_DISMISSED':
      return { ...state, error: null };
  }
}

const isRunning = (s: ChatState) =>
  s.session?.status === 'ACTIVE' && !s.session.openElsewhere && !s.loading && !s.ending;

/** Nothing is requested from the server while reconnecting. */
const isConnected = (s: ChatState) => isRunning(s) && !s.offline;

/** The interviewer is to speak and nothing is in the way: fetch the reply. */
export function needsReply(s: ChatState): boolean {
  return isConnected(s) && s.session?.turn === 'INTERVIEWER' && !s.streaming && !s.error;
}

/** The candidate can send an answer now (while offline it waits for the connection). */
export function canAnswer(s: ChatState): boolean {
  return isRunning(s) && s.session?.turn === 'CANDIDATE' && !s.streaming && s.sending === null;
}

/**
 * The candidate can end the interview now: it is running in this tab and no answer is being
 * sent. A reply being streamed does not prevent it (ending stops the stream).
 */
export function canEnd(s: ChatState): boolean {
  return isConnected(s) && s.sending === null;
}

/** This tab holds a running interview (send heartbeats). */
export function holdsInterview(s: ChatState): boolean {
  return s.session?.status === 'ACTIVE' && !s.session.openElsewhere && !s.offline;
}

/**
 * S12: after reconnecting, whether the answer that was in flight had reached the server: it is
 * the latest message (the server trims answers). Answers alternate with interviewer messages, so
 * an identical earlier answer cannot be mistaken for it.
 */
export function answerWasStored(session: SessionState, content: string): boolean {
  const last = session.messages.findLast((m) => m.role !== 'SYSTEM');
  return last?.role === 'CANDIDATE' && last.content === content.trim();
}

export interface ChatLine {
  key: string;
  role: SessionMessage['role'];
  content: string;
  /** Not saved yet: the answer being sent, or the reply being streamed. */
  pending: boolean;
}

/** What the chat shows: the saved transcript, then the answer being sent, then the draft. */
export function chatLines(s: ChatState): ChatLine[] {
  const lines: ChatLine[] = (s.session?.messages ?? []).map((m) => ({
    key: `m${m.seq}`,
    role: m.role,
    content: m.content,
    pending: false,
  }));
  if (s.sending !== null) {
    lines.push({ key: 'sending', role: 'CANDIDATE', content: s.sending, pending: true });
  }
  if (s.streaming && s.draft) {
    lines.push({ key: 'draft', role: 'INTERVIEWER', content: s.draft, pending: true });
  }
  return lines;
}
