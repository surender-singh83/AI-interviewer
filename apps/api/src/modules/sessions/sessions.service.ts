import {
  DEFAULT_INTERVIEW_SETTINGS,
  FINAL_SESSION_STATUSES,
  MAX_CLIENT_EVENTS_PER_SESSION,
  type RecordSessionEventRequest,
  type SessionState,
} from '@aiinterviewer/shared';

import { ConflictError } from '../../lib/errors';
import type { Logger } from '../../lib/logger';
import { tenantScope, type TenantScope } from '../../lib/tenant';
import type { CandidateIdentity } from '../candidate-access/candidate-access.service';
import { LlmUnusableAnswerError } from '../llm/llm.errors';
import type { LlmService } from '../llm/llm.service';
import { PROMPT_IDS } from '../llm/prompts';
import type { AnswerSignalInput, AnswerSignalOutput } from '../llm/prompts/answer-signal/v1';

import {
  buildSessionPlan,
  catchUpInactivity,
  checkTimers,
  decideAfterAnswer,
  decideOpening,
  DEFAULT_ORCHESTRATOR_CONFIG,
  liveElapsedSeconds,
  questionProgress,
  type AnswerSignal,
  type OrchestratorConfig,
  type SessionPlan,
  type TimerAction,
  type TurnDecision,
} from './session.orchestrator';
import type { EvaluationQueue } from '../evaluations/evaluations.queue';

import type { SessionConnections } from './sessions.connections';
import type {
  SessionRow,
  SessionsRepository,
  TemplatePlanRow,
  TurnContext,
} from './sessions.repository';
import {
  classifierExchange,
  classifierInput,
  FALLBACK_SIGNAL,
  findReplyLeak,
  interviewerInput,
  replyRecord,
  toAnswerSignal,
} from './sessions.turn';

// Live interview sessions (F09).
// S4 start / resume: no AI call; the opening message comes from the turn pipeline.
// S5 turns: `submitAnswer` stores the candidate's answer at once (nothing is lost if the model is
// slow or fails); `streamReply` then classifies it, lets the orchestrator decide, streams the
// interviewer's reply and stores it together with the new position. S6 serves it over SSE.
// S7 timers: `sweep` (run by a scheduled BullMQ job) sends time warnings, pauses / abandons idle
// sessions and ends interviews whose time is up; requests apply the same inactivity rules lazily.
// S11 end: `end` lets the candidate finish early (closing message, CANDIDATE_ENDED).
// S14 completion: a completed interview marks its application COMPLETED (same transaction) and
// queues its evaluation (F10); `queuePendingEvaluations` retries any that could not be queued.
// S13 telemetry: `recordEvent` stores tab-hidden / tab-visible / paste events (no content).

export interface SessionsServiceDeps {
  repository: SessionsRepository;
  llm: LlmService;
  logger: Logger;
  config?: OrchestratorConfig;
  /**
   * S8 — which browser tab holds each session. Optional so service-level tests that do not
   * exercise it can leave it out; the app always passes it, and the HTTP routes always send a
   * connection id.
   */
  connections?: SessionConnections;
  /**
   * S14 — queue for the evaluation (F10) of completed interviews. Optional for service-level
   * tests; the app always passes it.
   */
  evaluationQueue?: Pick<EvaluationQueue, 'enqueue'>;
  now?: () => Date;
}

/** A chunk of the interviewer's reply, then the state after it was saved. */
export type ReplyChunk = { type: 'text'; text: string } | { type: 'done'; state: SessionState };

const CONFLICT_MESSAGES = {
  SESSION_NOT_STARTED: 'The interview has not started yet.',
  SESSION_ENDED: 'This interview has ended.',
  SESSION_NOT_ACTIVE: 'The interview is paused. Reopen it to continue.',
  NOT_YOUR_TURN: 'Please wait for the interviewer.',
  REPLY_NOT_PENDING: 'The interviewer is waiting for your answer.',
  SESSION_OPEN_ELSEWHERE: 'This interview is open in another tab or window.',
} as const;

/** 409 with a machine-readable `details.reason` the client can act on. */
function sessionConflict(reason: keyof typeof CONFLICT_MESSAGES) {
  return new ConflictError(CONFLICT_MESSAGES[reason], { reason });
}

function planFor(
  template: TemplatePlanRow,
  session: Pick<SessionRow, 'durationMinutes' | 'allowFollowUps'>,
) {
  return buildSessionPlan(template, session);
}

/** Who writes next: the interviewer until the candidate has something to answer. */
function turnOf(session: SessionRow): SessionState['turn'] {
  if (session.status !== 'ACTIVE' && session.status !== 'PAUSED') return null;
  const last = session.messages.findLast((m) => m.role !== 'SYSTEM');
  return last?.role === 'INTERVIEWER' ? 'CANDIDATE' : 'INTERVIEWER';
}

/** The candidate-facing view: no template ids, intents or hints leave the server. */
export function toSessionState(
  session: SessionRow,
  template: TemplatePlanRow,
  plan: SessionPlan,
  now: Date,
  openElsewhere = false,
): SessionState {
  const sectionIds = [...new Set(plan.questions.map((q) => q.sectionId))];
  const current = plan.questions.find((q) => q.questionId === session.currentQuestionId);
  const sectionNumber = current ? sectionIds.indexOf(current.sectionId) + 1 : 0;
  const section = template.sections.find((s) => s.id === current?.sectionId);
  const elapsedSeconds = liveElapsedSeconds(session, now);

  return {
    id: session.id,
    status: session.status,
    endReason: session.endReason,
    startedAt: session.startedAt?.toISOString() ?? null,
    endedAt: session.endedAt?.toISOString() ?? null,
    turn: turnOf(session),
    progress: {
      questionNumber: current ? current.index + 1 : 0,
      questionCount: plan.questions.length,
      sectionNumber,
      sectionCount: sectionIds.length,
      sectionTitle: section?.title ?? null,
    },
    timer: {
      durationSeconds: plan.durationSeconds,
      elapsedSeconds,
      remainingSeconds: Math.max(0, plan.durationSeconds - elapsedSeconds),
      running: session.status === 'ACTIVE',
      serverNow: now.toISOString(),
    },
    messages: session.messages.map((m) => ({
      seq: m.seq,
      role: m.role,
      content: m.content,
      createdAt: m.createdAt.toISOString(),
    })),
    openElsewhere,
  };
}

export function createSessionsService({
  repository,
  llm,
  logger,
  config = DEFAULT_ORCHESTRATOR_CONFIG,
  now = () => new Date(),
  connections,
  evaluationQueue,
}: SessionsServiceDeps) {
  async function load(scope: TenantScope, candidate: CandidateIdentity) {
    const session = await repository.findByInvite(scope, candidate.inviteId);
    if (!session) throw sessionConflict('SESSION_NOT_STARTED');
    return session;
  }

  async function stateOf(
    scope: TenantScope,
    candidate: CandidateIdentity,
    at: Date,
    openElsewhere = false,
  ) {
    const session = await load(scope, candidate);
    const template = await repository.findTemplatePlan(scope, session.templateId);
    if (!template) throw new Error('Interview session has no template');
    return toSessionState(session, template, planFor(template, session), at, openElsewhere);
  }

  /**
   * S8 — whether this tab holds the session (claiming or renewing the lease). Finished sessions
   * need no holder; without a guard or a connection id (service-level callers) it always holds.
   */
  async function holds(
    session: Pick<SessionRow, 'id' | 'status'>,
    connectionId: string | undefined,
    takeOver = false,
  ): Promise<boolean> {
    if (!connections || !connectionId) return true;
    if (FINAL_SESSION_STATUSES.includes(session.status)) return true;
    return connections.claim(session.id, connectionId, { takeOver });
  }

  /** Answers and replies come only from the tab that holds the session. */
  async function requireHolder(
    session: Pick<SessionRow, 'id' | 'status'>,
    connectionId: string | undefined,
  ) {
    if (!(await holds(session, connectionId))) throw sessionConflict('SESSION_OPEN_ELSEWHERE');
  }

  /** First start: freeze the approved template and the job's settings into a new session. */
  async function create(scope: TenantScope, candidate: CandidateIdentity, at: Date) {
    const template = await repository.findApprovedTemplate(scope, candidate.jobId);
    if (!template) {
      throw new ConflictError('This interview is not ready yet. Please try again later.', {
        reason: 'TEMPLATE_NOT_APPROVED',
      });
    }
    const settings = (await repository.findJobSettings(scope, candidate.jobId)) ?? {
      durationMinutes: DEFAULT_INTERVIEW_SETTINGS.durationMinutes,
      allowFollowUps: DEFAULT_INTERVIEW_SETTINGS.allowFollowUps,
    };
    const first = planFor(template, settings).questions[0];
    if (!first) {
      throw new ConflictError('This interview is not ready yet. Please try again later.', {
        reason: 'TEMPLATE_EMPTY',
      });
    }
    // false = a concurrent request created it first; the caller re-reads either way.
    await repository.createStarted(
      scope,
      {
        applicationId: candidate.applicationId,
        inviteId: candidate.inviteId,
        templateId: template.id,
        durationMinutes: settings.durationMinutes,
        allowFollowUps: settings.allowFollowUps,
        currentSectionId: first.sectionId,
        currentQuestionId: first.questionId,
      },
      at,
    );
  }

  /** Returning to an existing session: catch up on inactivity, then resume if still running. */
  async function reopen(scope: TenantScope, session: SessionRow, at: Date) {
    if (FINAL_SESSION_STATUSES.includes(session.status)) return; // read-only from here on
    if (session.status === 'NOT_STARTED') {
      await repository.activate(scope, session, at);
      return;
    }
    const missed = catchUpInactivity(session, at, config);
    if (missed) await repository.applyInactivity(scope, session.id, missed);
    if (missed?.abandonedAt) return;
    if (session.status === 'PAUSED' || missed?.pausedAt) {
      await repository.resume(scope, session.id, at);
    } else {
      await repository.recordReconnect(scope, session.id, at);
    }
  }

  /** Classifies the latest answer; any failure falls back to "plain answer, no follow-up". */
  async function classify(
    session: SessionRow,
    template: TemplatePlanRow,
    context: TurnContext,
  ): Promise<AnswerSignal> {
    const exchange = classifierExchange(session.messages, session.currentQuestionId);
    const input =
      exchange && session.currentQuestionId
        ? classifierInput(template, context, session.currentQuestionId, exchange)
        : null;
    if (!input) return FALLBACK_SIGNAL;
    try {
      const { data } = await llm.generateStructured<AnswerSignalInput, AnswerSignalOutput>(
        { orgId: session.orgId, interviewSessionId: session.id },
        PROMPT_IDS.answerSignal,
        input,
      );
      return toAnswerSignal(data);
    } catch (err) {
      // Never log the answer itself (PII); the session id and the error type are enough.
      logger.warn(
        { sessionId: session.id, reason: err instanceof Error ? err.name : 'unknown' },
        'Answer classification failed; continuing as a plain answer',
      );
      return FALLBACK_SIGNAL;
    }
  }

  return {
    /**
     * POST /session/start — creates the candidate's session on first call and resumes it on
     * later calls. Always returns the full state and transcript. Finished sessions are returned
     * read-only; a new attempt needs a new invite.
     */
    async start(
      candidate: CandidateIdentity,
      options: { connectionId?: string; takeOver?: boolean } = {},
    ): Promise<SessionState> {
      const scope = tenantScope(candidate.orgId);
      const at = now();
      const existing = await repository.findByInvite(scope, candidate.inviteId);
      if (!existing) await create(scope, candidate, at); // concurrent creators: one row wins
      const session = existing ?? (await load(scope, candidate));
      // S8: another tab holds it → read-only view; no resume or reconnect from here.
      if (!(await holds(session, options.connectionId, options.takeOver))) {
        return stateOf(scope, candidate, at, true);
      }
      if (existing) await reopen(scope, existing, at);
      return stateOf(scope, candidate, at);
    },

    /**
     * POST /session/heartbeat — keeps this tab the holder while the candidate is typing. S11: once
     * the interview has ended (e.g. the timer job closed it) there is nothing to hold: 409
     * `SESSION_ENDED`, so an open tab learns of it within one heartbeat and reloads.
     */
    async heartbeat(candidate: CandidateIdentity, connectionId: string): Promise<void> {
      const scope = tenantScope(candidate.orgId);
      const session = await load(scope, candidate);
      if (FINAL_SESSION_STATUSES.includes(session.status)) throw sessionConflict('SESSION_ENDED');
      await requireHolder(session, connectionId);
      // S12: a tab left open learns of an inactivity pause (409 SESSION_NOT_ACTIVE, the timer
      // stops in the UI until the candidate continues via start) or of the abandon. Applied
      // lazily here too, so it works between timer sweeps or with the workers switched off.
      // Heartbeats are not activity: they never postpone the pause.
      const missed = catchUpInactivity(session, now(), config);
      if (missed) await repository.applyInactivity(scope, session.id, missed);
      if (missed?.abandonedAt) throw sessionConflict('SESSION_ENDED');
      if (session.status === 'PAUSED' || missed?.pausedAt) {
        throw sessionConflict('SESSION_NOT_ACTIVE');
      }
    },

    /**
     * POST /session/events (S13) — stores a telemetry event from the tab holding a running
     * interview (finished ones: 409 SESSION_ENDED, another tab: 409 SESSION_OPEN_ELSEWHERE).
     * Past the per-session cap events are accepted but not stored. Never logs the payload.
     */
    async recordEvent(
      candidate: CandidateIdentity,
      event: RecordSessionEventRequest,
      connectionId?: string,
    ): Promise<void> {
      const scope = tenantScope(candidate.orgId);
      const session = await load(scope, candidate);
      if (FINAL_SESSION_STATUSES.includes(session.status)) throw sessionConflict('SESSION_ENDED');
      await requireHolder(session, connectionId);
      const { type, ...payload } = event;
      await repository.recordClientEvent(
        scope,
        session.id,
        { type, payload },
        MAX_CLIENT_EVENTS_PER_SESSION,
        now(),
      );
    },

    /**
     * POST /session/end (S11) — the candidate ends the interview early. The interviewer writes a
     * short closing (in place of a pending reply) and the session completes with CANDIDATE_ENDED;
     * if the model fails it completes without the closing. A PAUSED session is resumed first so
     * the time away is not charged. Ending an interview that has already ended returns its state
     * unchanged (a double click or a race with the timer is not an error).
     */
    async end(candidate: CandidateIdentity, connectionId?: string): Promise<SessionState> {
      const scope = tenantScope(candidate.orgId);
      for (let attempt = 1; attempt <= MAX_END_ATTEMPTS; attempt += 1) {
        const at = now();
        let session = await load(scope, candidate);
        if (FINAL_SESSION_STATUSES.includes(session.status)) break;
        await requireHolder(session, connectionId);
        if (session.status === 'NOT_STARTED') throw sessionConflict('SESSION_NOT_STARTED');

        const missed = catchUpInactivity(session, at, config);
        if (missed) await repository.applyInactivity(scope, session.id, missed);
        if (missed?.abandonedAt) break; // ended by inactivity already
        if (session.status === 'PAUSED' || missed?.pausedAt) {
          await repository.resume(scope, session.id, at);
          session = await load(scope, candidate);
        }

        const ended =
          attempt < MAX_END_ATTEMPTS
            ? await closeSession(scope, session, 'CANDIDATE_ENDED')
            : await endWithoutClosing(scope, session, 'CANDIDATE_ENDED');
        if (ended) {
          logger.info({ sessionId: session.id }, 'Candidate ended the interview');
          break;
        }
      }
      return stateOf(scope, candidate, now());
    },

    /**
     * POST /session/messages — stores the candidate's answer to the current question. A PAUSED
     * session is resumed first. The interviewer's reply follows through `streamReply`.
     */
    async submitAnswer(
      candidate: CandidateIdentity,
      content: string,
      connectionId?: string,
    ): Promise<SessionState> {
      const scope = tenantScope(candidate.orgId);
      const at = now();
      let session = await load(scope, candidate);
      if (FINAL_SESSION_STATUSES.includes(session.status)) throw sessionConflict('SESSION_ENDED');
      await requireHolder(session, connectionId);
      if (session.status === 'NOT_STARTED') throw sessionConflict('SESSION_NOT_STARTED');

      const missed = catchUpInactivity(session, at, config);
      if (missed) await repository.applyInactivity(scope, session.id, missed);
      if (missed?.abandonedAt) throw sessionConflict('SESSION_ENDED');
      if (session.status === 'PAUSED' || missed?.pausedAt) {
        await repository.resume(scope, session.id, at);
        session = await load(scope, candidate);
      }

      if (session.status !== 'ACTIVE') throw sessionConflict('SESSION_NOT_ACTIVE');
      if (turnOf(session) !== 'CANDIDATE') throw sessionConflict('NOT_YOUR_TURN');
      const saved = await repository.appendCandidateMessage(
        scope,
        {
          sessionId: session.id,
          expectedSeq: session.nextSeq,
          content,
          templateQuestionId: session.currentQuestionId,
        },
        at,
      );
      if (!saved) throw sessionConflict('NOT_YOUR_TURN');
      return stateOf(scope, candidate, at);
    },

    /**
     * Writes the interviewer's next message: the opening (greeting + first question) when there is
     * none yet, otherwise the reply to the latest answer. Yields text as the model writes it, then
     * the saved state. Nothing is stored unless the whole reply was produced, so a failed or
     * abandoned stream can simply be retried.
     */
    async *streamReply(
      candidate: CandidateIdentity,
      connectionId?: string,
    ): AsyncGenerator<ReplyChunk> {
      const scope = tenantScope(candidate.orgId);
      const at = now();
      const session = await load(scope, candidate);
      if (FINAL_SESSION_STATUSES.includes(session.status)) throw sessionConflict('SESSION_ENDED');
      await requireHolder(session, connectionId);
      // A retry long after the answer (e.g. the model was down): apply the inactivity that is due
      // first, so time away is never charged to the interview and stale sessions end.
      const missed = catchUpInactivity(session, at, config);
      if (missed) {
        await repository.applyInactivity(scope, session.id, missed);
        throw sessionConflict(missed.abandonedAt ? 'SESSION_ENDED' : 'SESSION_NOT_ACTIVE');
      }
      if (session.status !== 'ACTIVE') throw sessionConflict('SESSION_NOT_ACTIVE');
      if (turnOf(session) !== 'INTERVIEWER') throw sessionConflict('REPLY_NOT_PENDING');

      const { template, context } = await turnInputs(scope, session);
      const plan = planFor(template, session);
      const elapsedSeconds = liveElapsedSeconds(session, at);

      let decision: TurnDecision;
      if (!session.messages.some((m) => m.role === 'INTERVIEWER')) {
        decision = decideOpening(plan);
      } else {
        const signal = await classify(session, template, context);
        const progress = session.currentQuestionId
          ? questionProgress(session.messages, session.currentQuestionId)
          : { followUpsAsked: 0, redirects: 0 };
        decision = decideAfterAnswer(
          plan,
          { currentQuestionId: session.currentQuestionId, ...progress, elapsedSeconds },
          signal,
          config,
        );
      }

      const { content, llmCallId } = yield* writeReply(session, {
        decision,
        plan,
        template,
        context,
        elapsedSeconds,
      });
      const savedAt = now();
      const saved = await saveReply(scope, session, decision, content, llmCallId, savedAt);
      if (!saved) throw sessionConflict('REPLY_NOT_PENDING');
      yield { type: 'done', state: await stateOf(scope, candidate, savedAt) };
    },

    /**
     * S7 — the timer check for one session, run by the scheduled job: sends due time warnings,
     * pauses / abandons after inactivity (as of the due times) and ends the interview when the
     * time is up, with a closing message when the model can write one. Applies actions until
     * nothing is due; returns them in order.
     */
    checkSession,

    /**
     * S14 — queues the evaluation of completed interviews whose inline queueing failed (run with
     * the timer sweep). Returns how many were queued.
     */
    async queuePendingEvaluations(): Promise<number> {
      if (!evaluationQueue) return 0;
      let queued = 0;
      for (const { id, orgId } of await repository.listUnqueuedEvaluations(SWEEP_PAGE_SIZE)) {
        if (await queueEvaluation(tenantScope(orgId), id)) queued += 1;
      }
      if (queued > 0) logger.info({ queued }, 'Pending evaluations queued');
      return queued;
    },

    /** S7 — runs `checkSession` for every session that may have something due. */
    async sweep(): Promise<{ checked: number; actions: number; failed: number }> {
      const result = { checked: 0, actions: 0, failed: 0 };
      const abandonCutoff = new Date(now().getTime() - config.abandonAfterInactiveSeconds * 1000);
      let afterId: string | undefined;
      for (;;) {
        const page = await repository.listForTimers(abandonCutoff, {
          afterId,
          limit: SWEEP_PAGE_SIZE,
        });
        for (let i = 0; i < page.length; i += SWEEP_CONCURRENCY) {
          await Promise.all(
            page.slice(i, i + SWEEP_CONCURRENCY).map(async ({ id, orgId }) => {
              result.checked += 1;
              try {
                // Await first: `+=` would read the total before the await and lose parallel updates.
                const applied = await checkSession(orgId, id);
                result.actions += applied.length;
              } catch (err) {
                result.failed += 1;
                logger.error(
                  { sessionId: id, reason: err instanceof Error ? err.name : 'unknown' },
                  'Session timer check failed',
                );
              }
            }),
          );
        }
        if (page.length < SWEEP_PAGE_SIZE) break;
        afterId = page.at(-1)!.id;
      }
      return result;
    },
  };

  async function turnInputs(scope: TenantScope, session: SessionRow) {
    const template = await repository.findTemplatePlan(scope, session.templateId);
    const context = await repository.findTurnContext(scope, session.applicationId);
    if (!template || !context) {
      throw new Error('Interview session is missing its template or job');
    }
    return { template, context };
  }

  /**
   * Streams the interviewer's wording of `decision`: yields text as the model writes it and
   * returns the whole reply. An empty reply is unusable (nothing is stored).
   */
  async function* writeReply(
    session: SessionRow,
    args: {
      decision: TurnDecision;
      plan: SessionPlan;
      template: TemplatePlanRow;
      context: TurnContext;
      elapsedSeconds: number;
    },
  ): AsyncGenerator<{ type: 'text'; text: string }, { content: string; llmCallId: string | null }> {
    const input = interviewerInput({ ...args, messages: session.messages });
    let text = '';
    let llmCallId: string | null = null;
    let truncated = false;
    for await (const chunk of llm.stream(
      { orgId: session.orgId, interviewSessionId: session.id },
      PROMPT_IDS.interviewerTurn,
      input,
    )) {
      if (chunk.type === 'text') {
        yield chunk;
      } else {
        text = chunk.text;
        llmCallId = chunk.llmCallId;
        truncated = chunk.truncated;
      }
    }
    if (truncated) {
      // Cut off at the token limit: it may be missing the question itself, so it is never saved
      // as if complete. Nothing is stored; the client retries (a new wording usually fits).
      logger.warn({ sessionId: session.id }, 'Interviewer reply hit the token limit; not saved');
      throw new LlmUnusableAnswerError();
    }
    const content = text.trim();
    if (!content) throw new LlmUnusableAnswerError();
    // S9: a reply that echoes its instructions or the question's intent / follow-up directions is
    // never saved. The candidate's client drops the streamed draft on the error event and retries;
    // the transcript (what evaluation and recruiters see) stays clean. Never log the reply itself.
    const leak = findReplyLeak(content, input);
    if (leak) {
      logger.warn(
        { sessionId: session.id, leak },
        'Interviewer reply leaked instructions; not saved',
      );
      throw new LlmUnusableAnswerError();
    }
    return { content, llmCallId };
  }

  /** Saves a reply and the session change its decision implies. False if the session moved on. */
  async function saveReply(
    scope: TenantScope,
    session: SessionRow,
    decision: TurnDecision,
    content: string,
    llmCallId: string | null,
    savedAt: Date,
  ): Promise<boolean> {
    const record = replyRecord(decision, liveElapsedSeconds(session, savedAt));
    const saved = await repository.saveReply(
      scope,
      { sessionId: session.id, expectedSeq: session.nextSeq, content, llmCallId, ...record },
      savedAt,
    );
    if (saved && record.update.kind === 'COMPLETE') await queueEvaluation(scope, session.id);
    return saved;
  }

  /**
   * S14 — the interview completed (its application is already COMPLETED, same transaction):
   * queue its evaluation (F10). A failure is logged and never fails the candidate's request; the
   * outbox column keeps it pending and the timer sweep queues it later.
   */
  async function queueEvaluation(scope: TenantScope, sessionId: string): Promise<boolean> {
    if (!evaluationQueue) return false;
    try {
      await evaluationQueue.enqueue({ orgId: scope.orgId, sessionId });
      await repository.markEvaluationQueued(scope, sessionId, now());
      return true;
    } catch (err) {
      logger.warn(
        { sessionId, reason: err instanceof Error ? err.name : 'unknown' },
        'Could not queue the evaluation; the timer sweep will retry',
      );
      return false;
    }
  }

  /** Ends an ACTIVE session without a closing message. False when it is no longer ACTIVE. */
  async function endWithoutClosing(
    scope: TenantScope,
    session: SessionRow,
    endReason: CloseReason,
  ): Promise<boolean> {
    const at = now();
    const ended = await repository.endSession(
      scope,
      session.id,
      { endReason, elapsedSeconds: liveElapsedSeconds(session, at) },
      at,
    );
    if (ended) await queueEvaluation(scope, session.id);
    return ended;
  }

  /**
   * Time is up (S7) or the candidate ends the interview (S11): the interviewer writes a short
   * closing and the session completes with `endReason`. If the closing cannot be written, the
   * interview still ends, without it. A pending reply is replaced by the closing. Returns false
   * when the session changed meanwhile (an answer or reply was saved first): check again.
   */
  async function closeSession(
    scope: TenantScope,
    session: SessionRow,
    endReason: CloseReason,
  ): Promise<boolean> {
    const decision: TurnDecision = { type: 'WRAP_UP', endReason };
    let reply: { content: string; llmCallId: string | null };
    try {
      const { template, context } = await turnInputs(scope, session);
      const replyStream = writeReply(session, {
        decision,
        plan: planFor(template, session),
        template,
        context,
        elapsedSeconds: liveElapsedSeconds(session, now()),
      });
      let step = await replyStream.next();
      while (!step.done) step = await replyStream.next();
      reply = step.value;
    } catch (err) {
      logger.warn(
        { sessionId: session.id, reason: err instanceof Error ? err.name : 'unknown' },
        'Closing message failed; ending the interview without it',
      );
      return endWithoutClosing(scope, session, endReason);
    }
    return saveReply(scope, session, decision, reply.content, reply.llmCallId, now());
  }

  async function checkSession(orgId: string, sessionId: string): Promise<TimerAction['type'][]> {
    const scope = tenantScope(orgId);
    const applied: TimerAction['type'][] = [];
    for (let step = 0; step < MAX_TIMER_STEPS; step += 1) {
      const session = await repository.findById(scope, sessionId);
      if (!session?.lastActivityAt) break;
      const at = now();
      // Inactivity first, as of its due times (time away is never charged to the interview),
      // unless the time had already run out before the pause was due: then time up wins. With
      // regular checks both are never due at once; this matters after missed checks.
      const missed = catchUpInactivity(session, at, config);
      const timeLimit = session.durationMinutes * 60 + config.timeUpGraceSeconds;
      if (missed && !(missed.pausedAt && missed.elapsedSeconds >= timeLimit)) {
        await repository.applyInactivity(scope, sessionId, missed);
        if (missed.pausedAt) applied.push('PAUSE');
        if (missed.abandonedAt) applied.push('ABANDON');
        continue;
      }

      const action = checkTimers(
        {
          status: session.status,
          durationSeconds: session.durationMinutes * 60,
          elapsedSeconds: liveElapsedSeconds(session, at),
          lastActivityAt: session.lastActivityAt,
          now: at,
          warningsSent:
            session.status === 'ACTIVE' ? await repository.findWarningsSent(scope, sessionId) : [],
        },
        config,
      );
      if (!action) break;

      if (action.type === 'TIME_WARNING') {
        if (!(await repository.recordTimeWarning(scope, sessionId, action.minutesLeft, at))) break;
        applied.push(action.type);
      } else if (action.type === 'TIME_UP') {
        if (!(await closeSession(scope, session, 'TIME_UP'))) continue; // moved on: re-check
        applied.push(action.type);
        break;
      } else {
        break; // PAUSE / ABANDON are applied above, with their exact due times
      }
    }
    if (applied.length > 0) logger.info({ sessionId, actions: applied }, 'Session timers applied');
    return applied;
  }
}

/** Ways an interview is closed outside the turn pipeline (with a closing message if possible). */
type CloseReason = 'TIME_UP' | 'CANDIDATE_ENDED';

/**
 * S11 — attempts to end with a closing message before ending without one: each lost race with a
 * reply or answer saved meanwhile costs one attempt, and the last one never needs the model.
 */
const MAX_END_ATTEMPTS = 3;

/** Upper bound on actions per session per check (e.g. warning, then pause, then abandon). */
const MAX_TIMER_STEPS = 5;
const SWEEP_PAGE_SIZE = 100;
/** Sessions checked in parallel; a time-up check may wait for a closing message from the model. */
const SWEEP_CONCURRENCY = 5;

export type SessionsService = ReturnType<typeof createSessionsService>;
