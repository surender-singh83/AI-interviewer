import { z } from 'zod';

// F09 — live interview sessions. These lists mirror the Prisma enums in apps/api (a test there
// keeps them in sync).

export const SESSION_STATUSES = [
  'NOT_STARTED',
  'ACTIVE',
  'PAUSED',
  'COMPLETED',
  'ABANDONED',
  'TERMINATED',
] as const;
export const sessionStatusSchema = z.enum(SESSION_STATUSES);
export type SessionStatus = z.infer<typeof sessionStatusSchema>;

/** Statuses after which the session can no longer change. */
export const FINAL_SESSION_STATUSES: readonly SessionStatus[] = [
  'COMPLETED',
  'ABANDONED',
  'TERMINATED',
];

export const SESSION_END_REASONS = [
  'QUESTIONS_EXHAUSTED',
  'TIME_UP',
  'CANDIDATE_ENDED',
  'INACTIVITY',
  'POLICY_VIOLATION',
] as const;
export const sessionEndReasonSchema = z.enum(SESSION_END_REASONS);
export type SessionEndReason = z.infer<typeof sessionEndReasonSchema>;

export const SESSION_MESSAGE_ROLES = ['INTERVIEWER', 'CANDIDATE', 'SYSTEM'] as const;
export const sessionMessageRoleSchema = z.enum(SESSION_MESSAGE_ROLES);
export type SessionMessageRole = z.infer<typeof sessionMessageRoleSchema>;

export const SESSION_EVENT_TYPES = [
  'TAB_HIDDEN',
  'TAB_VISIBLE',
  'PASTE',
  'RECONNECT',
  'TIME_WARNING',
  'PAUSED',
  'RESUMED',
] as const;
export const sessionEventTypeSchema = z.enum(SESSION_EVENT_TYPES);
export type SessionEventType = z.infer<typeof sessionEventTypeSchema>;

/** One transcript entry as the candidate sees it (no internal ids, intents or hints). */
export const sessionMessageSchema = z.object({
  seq: z.number().int().positive(),
  role: sessionMessageRoleSchema,
  content: z.string(),
  createdAt: z.iso.datetime(),
});
export type SessionMessage = z.infer<typeof sessionMessageSchema>;

/**
 * The candidate's live interview (F09-S4): state, progress, server-side timer and the full
 * transcript. Returned by start/resume and used to restore the chat after a refresh.
 */
export const sessionStateSchema = z.object({
  id: z.uuid(),
  status: sessionStatusSchema,
  endReason: sessionEndReasonSchema.nullable(),
  startedAt: z.iso.datetime().nullable(),
  endedAt: z.iso.datetime().nullable(),
  /**
   * Who is expected to write next: the INTERVIEWER while a reply is pending, the CANDIDATE when
   * it is their turn to answer, null when the session is not running.
   */
  turn: z.enum(['INTERVIEWER', 'CANDIDATE']).nullable(),
  progress: z.object({
    /** 1-based number of the current planned question; 0 before the first one. */
    questionNumber: z.number().int().nonnegative(),
    questionCount: z.number().int().nonnegative(),
    sectionNumber: z.number().int().nonnegative(),
    sectionCount: z.number().int().nonnegative(),
    sectionTitle: z.string().nullable(),
  }),
  timer: z.object({
    durationSeconds: z.number().int().positive(),
    elapsedSeconds: z.number().int().nonnegative(),
    remainingSeconds: z.number().int().nonnegative(),
    /** Whether the clock is running (ACTIVE). */
    running: z.boolean(),
    /** Server time of this snapshot; the client counts down from here. */
    serverNow: z.iso.datetime(),
  }),
  messages: z.array(sessionMessageSchema),
  /**
   * F09-S8: the interview is open in another browser tab, which holds it. This view is read-only
   * (answers and replies are refused with 409 `SESSION_OPEN_ELSEWHERE`) until the candidate takes
   * over with `POST /session/start { takeOver: true }`.
   */
  openElsewhere: z.boolean(),
});
export type SessionState = z.infer<typeof sessionStateSchema>;

/** Longest answer a candidate can send in one message (the chat box enforces it too). */
export const SESSION_ANSWER_MAX_LENGTH = 4_000;

/** POST /session/messages — the candidate's answer. */
export const submitSessionMessageRequestSchema = z.object({
  content: z.string().trim().min(1, 'Write an answer first.').max(SESSION_ANSWER_MAX_LENGTH),
});
export type SubmitSessionMessageRequest = z.infer<typeof submitSessionMessageRequestSchema>;

/**
 * F09-S8 — every live-interview request names its browser tab with this header: a UUID the tab
 * creates once and keeps in sessionStorage (so a refresh stays the same tab). One tab at a time
 * holds the interview; the others get a read-only view.
 */
export const SESSION_CONNECTION_HEADER = 'x-interview-connection';
export const sessionConnectionIdSchema = z.uuid('Send a UUID identifying this browser tab.');

/** POST /session/start — `takeOver` moves the interview to this tab from another one. */
export const startSessionRequestSchema = z.object({
  takeOver: z.boolean().default(false),
});
export type StartSessionRequest = z.infer<typeof startSessionRequestSchema>;

/**
 * F09-S13 — telemetry the candidate's browser reports (`POST /session/events`). Only these types
 * come from the client (the others are recorded by the server), and payloads carry small numbers
 * only: never the pasted text, never anything typed. The consent text tells candidates.
 */
export const CLIENT_SESSION_EVENT_TYPES = ['TAB_HIDDEN', 'TAB_VISIBLE', 'PASTE'] as const;
export const recordSessionEventRequestSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('TAB_HIDDEN') }),
  /** Back on the interview tab; how long it was hidden (capped at a day). */
  z.strictObject({
    type: z.literal('TAB_VISIBLE'),
    hiddenSeconds: z.number().int().min(0).max(86_400),
  }),
  /** Text pasted into the answer box: its length only. */
  z.strictObject({
    type: z.literal('PASTE'),
    chars: z.number().int().min(1).max(1_000_000),
  }),
]);
export type RecordSessionEventRequest = z.infer<typeof recordSessionEventRequestSchema>;

/** Client events stored per session at most; later ones are accepted but not stored. */
export const MAX_CLIENT_EVENTS_PER_SESSION = 500;
