'use client';

import {
  FINAL_SESSION_STATUSES,
  type RecordSessionEventRequest,
  type SessionState,
} from '@aiinterviewer/shared';
import { useCallback, useEffect, useReducer, useRef } from 'react';

import { isApiError } from '@/lib/api';
import {
  endInterviewSession,
  recordInterviewEvent,
  sendInterviewHeartbeat,
  startInterviewSession,
  streamInterviewReply,
  submitInterviewAnswer,
} from '@/lib/api/sessions';
import { clearAnswerDraft } from '@/lib/interview/answer-draft';
import {
  answerWasStored,
  chatReducer,
  holdsInterview,
  initialChatState,
  needsReply,
  type ChatError,
  type ChatErrorKind,
  type ChatState,
} from '@/lib/interview/chat-state';
import { interviewConnectionId } from '@/lib/interview/connection-id';
import {
  conflictReason,
  isNetworkError,
  isRetryableServerError,
  MAX_REPLY_RETRIES,
  reconnectDelayMs,
  replyRetryDelayMs,
} from '@/lib/interview/reconnect';

import { useInterviewTelemetry } from './use-interview-telemetry';

// F09-S10 — drives the candidate's live interview: opens (or resumes) the session, streams the
// interviewer's replies whenever it is their turn, sends answers and keeps this tab the holder.
// S11: ends the interview on request; a heartbeat refused because the interview ended (time up)
// reloads the state, so the completion screen appears without a refresh.
// S12: a lost connection (failed request, cut stream, browser offline) starts one reconnect loop
// that reloads the state when the server is reachable again; an answer caught by it is either
// found stored or sent again, never lost or doubled. Failed replies are retried by themselves.

/** The API's lease lasts 45 s after the last request (F09-S8). */
export const HEARTBEAT_INTERVAL_MS = 15_000;
/** Conflicts are fixed by reloading the state; give up after this many in a row. */
const MAX_RESYNCS = 2;

const EXPIRED_MESSAGE =
  'Your interview session has expired or is not open in this browser. Open the link from your invitation email again.';
const GENERIC_MESSAGE = 'Something went wrong. Please try again.';
const RETRYING_MESSAGE = 'The interviewer is taking a moment. Trying again…';

function toChatError(err: unknown, kind: ChatErrorKind): ChatError {
  if (isApiError(err) && err.status === 401) return { kind: 'expired', message: EXPIRED_MESSAGE };
  return { kind, message: isApiError(err) ? err.message : GENERIC_MESSAGE };
}

const isConflict = (err: unknown) => isApiError(err) && err.status === 409;
const isLive = (s: ChatState) =>
  s.session !== null && !FINAL_SESSION_STATUSES.includes(s.session.status);

export function useInterviewChat() {
  const [state, dispatch] = useReducer(chatReducer, initialChatState);
  const stateRef = useRef(state);
  const connectionRef = useRef<string | null>(null);
  const streamRef = useRef<AbortController | null>(null);
  const answerRef = useRef<AbortController | null>(null);
  const resyncsRef = useRef(0);
  const replyRetriesRef = useRef(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startedRef = useRef(false);
  const unmountedRef = useRef(false);
  /** The running reconnect loop, shared by everyone who lost the connection. */
  const reconnectingRef = useRef<Promise<SessionState | null> | null>(null);
  /** Ends the reconnect loop's current wait early (back online, "Try now", unmount). */
  const wakeRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    stateRef.current = state;
  });

  const connectionId = () => (connectionRef.current ??= interviewConnectionId());

  /**
   * S12 — waits until the server is reachable again and reloads the state (server state wins).
   * Resolves with it, or null if the interview cannot be reopened (the error is shown).
   * Concurrent callers share one loop. No START_REQUESTED: the chat stays usable meanwhile.
   */
  const reconnect = useCallback((): Promise<SessionState | null> => {
    dispatch({ type: 'CONNECTION_LOST' });
    streamRef.current?.abort();
    answerRef.current?.abort();
    reconnectingRef.current ??= (async () => {
      for (let attempt = 0; ; attempt += 1) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(wake, reconnectDelayMs(attempt));
          function wake() {
            clearTimeout(timer);
            wakeRef.current = null;
            resolve();
          }
          wakeRef.current = wake;
        });
        if (unmountedRef.current) return null;
        try {
          const session = await startInterviewSession(connectionId());
          resyncsRef.current = 0;
          dispatch({ type: 'SESSION_LOADED', session, at: Date.now() });
          return session;
        } catch (err) {
          if (isNetworkError(err)) continue;
          dispatch({ type: 'START_FAILED', error: toChatError(err, 'start') });
          return null;
        }
      }
    })().finally(() => {
      reconnectingRef.current = null;
    });
    return reconnectingRef.current;
  }, []);

  /** Opens or resumes the interview; also how every conflict is resolved (server state wins). */
  const load = useCallback(
    async (takeOver = false) => {
      dispatch({ type: 'START_REQUESTED' });
      try {
        dispatch({
          type: 'SESSION_LOADED',
          session: await startInterviewSession(connectionId(), takeOver),
          at: Date.now(),
        });
      } catch (err) {
        if (isNetworkError(err)) void reconnect();
        else dispatch({ type: 'START_FAILED', error: toChatError(err, 'start') });
      }
    },
    [reconnect],
  );

  /** After a 409 the state moved on (another tab, a timer, a finished interview): reload it. */
  const resync = useCallback(
    (err: unknown, kind: ChatErrorKind, failed: (error: ChatError) => void) => {
      if (resyncsRef.current >= MAX_RESYNCS) {
        failed(toChatError(err, kind));
        return;
      }
      resyncsRef.current += 1;
      void load();
    },
    [load],
  );

  const streamReply = useCallback(async () => {
    if (streamRef.current) return; // one reply at a time
    const controller = new AbortController();
    streamRef.current = controller;
    dispatch({ type: 'REPLY_STARTED' });
    try {
      for await (const event of streamInterviewReply(connectionId(), controller.signal)) {
        if (event.type === 'text') dispatch({ type: 'REPLY_TEXT', text: event.text });
        else {
          resyncsRef.current = 0;
          replyRetriesRef.current = 0;
          dispatch({ type: 'REPLY_DONE', session: event.state, at: Date.now() });
        }
      }
    } catch (err) {
      if (controller.signal.aborted) {
        dispatch({ type: 'REPLY_CANCELLED' });
      } else if (isNetworkError(err)) {
        // Not saved (or saved after we lost it): after the reload it streams again, or it is
        // already in the transcript.
        dispatch({ type: 'REPLY_CANCELLED' });
        void reconnect();
      } else if (isConflict(err)) {
        dispatch({ type: 'REPLY_CANCELLED' });
        resync(err, 'reply', (error) => dispatch({ type: 'REPLY_FAILED', error }));
      } else if (isRetryableServerError(err) && replyRetriesRef.current < MAX_REPLY_RETRIES) {
        // Model busy, or the reply was discarded (F09-S9 leak guard): nothing was saved.
        const delay = replyRetryDelayMs(replyRetriesRef.current);
        replyRetriesRef.current += 1;
        dispatch({ type: 'REPLY_FAILED', error: { kind: 'retrying', message: RETRYING_MESSAGE } });
        retryTimerRef.current = setTimeout(() => dispatch({ type: 'ERROR_DISMISSED' }), delay);
      } else {
        dispatch({ type: 'REPLY_FAILED', error: toChatError(err, 'reply') });
      }
    } finally {
      if (streamRef.current === controller) streamRef.current = null;
    }
  }, [reconnect, resync]);

  /**
   * Sends an answer; true once the server has stored it. If the connection drops on the way, it
   * waits for the reconnect, then checks the transcript: already stored → done; otherwise it is
   * sent again while it is still the candidate's turn. Nothing is lost or stored twice.
   */
  const sendAnswer = useCallback(
    async (content: string): Promise<boolean> => {
      dispatch({ type: 'ANSWER_SENT', content });
      for (;;) {
        const controller = new AbortController();
        answerRef.current = controller;
        try {
          const session = await submitInterviewAnswer(connectionId(), content, controller.signal);
          resyncsRef.current = 0;
          dispatch({ type: 'ANSWER_SAVED', session, at: Date.now() });
          return true;
        } catch (err) {
          if (controller.signal.aborted || isNetworkError(err)) {
            const session = await reconnect();
            if (session && answerWasStored(session, content)) {
              dispatch({ type: 'ANSWER_SAVED', session, at: Date.now() });
              return true;
            }
            const canResend =
              session?.status === 'ACTIVE' &&
              session.turn === 'CANDIDATE' &&
              !session.openElsewhere;
            if (canResend && !unmountedRef.current) continue;
            dispatch({ type: 'ANSWER_FAILED', error: null }); // the text stays in the box
            return false;
          }
          dispatch({ type: 'ANSWER_FAILED', error: toChatError(err, 'answer') });
          if (isConflict(err)) void load();
          return false;
        } finally {
          if (answerRef.current === controller) answerRef.current = null;
        }
      }
    },
    [load, reconnect],
  );

  // Open the interview once (Strict Mode runs effects twice in development).
  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    void load();
  }, [load]);

  // Leaving the page: stop a streaming reply (the server then saves nothing) and any waiting.
  // (Strict Mode mounts twice in development: the flag must be reset on every mount.)
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      streamRef.current?.abort();
      wakeRef.current?.();
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    };
  }, []);

  // S12: the browser knows first when the network goes; reconnect at once when it is back.
  useEffect(() => {
    const offline = () => {
      if (isLive(stateRef.current)) void reconnect();
    };
    const online = () => wakeRef.current?.();
    window.addEventListener('offline', offline);
    window.addEventListener('online', online);
    return () => {
      window.removeEventListener('offline', offline);
      window.removeEventListener('online', online);
    };
  }, [reconnect]);

  const replyDue = needsReply(state);
  useEffect(() => {
    if (replyDue) void streamReply();
  }, [replyDue, streamReply]);

  const holding = holdsInterview(state);
  useEffect(() => {
    if (!holding) return;
    const timer = setInterval(() => {
      sendInterviewHeartbeat(connectionId()).catch((err: unknown) => {
        if (isNetworkError(err)) void reconnect();
        // S12: paused for inactivity: stop the clock until the candidate continues.
        else if (conflictReason(err) === 'SESSION_NOT_ACTIVE') {
          dispatch({ type: 'PAUSE_DETECTED', at: Date.now() });
        }
        // Another tab took over (reload shows this tab read-only), or the interview ended.
        else if (isConflict(err)) void load();
      });
    }, HEARTBEAT_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [holding, load, reconnect]);

  // S13: tab hidden / visible while this tab holds the running interview (best effort).
  const reportEvent = useCallback((event: RecordSessionEventRequest) => {
    void recordInterviewEvent(connectionId(), event);
  }, []);
  useInterviewTelemetry(holding, reportEvent);

  // The interview is over: the unsent-answer draft kept for this tab is no longer needed.
  const finishedId =
    state.session && FINAL_SESSION_STATUSES.includes(state.session.status)
      ? state.session.id
      : null;
  useEffect(() => {
    if (finishedId) clearAnswerDraft(finishedId);
  }, [finishedId]);

  return {
    state,
    sendAnswer,
    /** Report a telemetry event (S13), e.g. a paste into the answer box. */
    reportEvent,
    /** Retry after an error: reload if the session could not be opened, else ask for the reply. */
    retry: useCallback(() => {
      resyncsRef.current = 0;
      replyRetriesRef.current = 0;
      if (state.error?.kind === 'start' || !state.session) void load();
      else dispatch({ type: 'ERROR_DISMISSED' });
    }, [load, state.error?.kind, state.session]),
    /** Try to reconnect now instead of waiting for the next attempt. */
    reconnectNow: useCallback(() => wakeRef.current?.(), []),
    /** Continue a paused interview (start resumes it). */
    resume: useCallback(() => void load(), [load]),
    /** End the interview early (after the candidate confirmed); stops a reply being streamed. */
    endInterview: useCallback(async () => {
      dispatch({ type: 'END_REQUESTED' }); // first, so the aborted reply is not requested again
      streamRef.current?.abort();
      try {
        const session = await endInterviewSession(connectionId());
        resyncsRef.current = 0;
        dispatch({ type: 'END_DONE', session, at: Date.now() });
      } catch (err) {
        dispatch({ type: 'END_FAILED', error: toChatError(err, 'end') });
        if (isNetworkError(err)) void reconnect();
        else if (isConflict(err)) void load(); // e.g. another tab holds it: show the current state
      }
    }, [load, reconnect]),
    /** Move the interview to this tab from another one. */
    takeOver: useCallback(() => void load(true), [load]),
  };
}
