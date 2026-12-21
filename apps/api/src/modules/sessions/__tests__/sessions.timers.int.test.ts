import { Queue } from 'bullmq';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { consentedCandidate } from '../../../test/candidate-helpers';
import { captureLogger, silentLogger } from '../../../test/helpers';
import { setupIntegration } from '../../../test/integration/setup';
import type { Logger } from '../../../lib/logger';
import type { CandidateIdentity } from '../../candidate-access/candidate-access.service';
import { createLlmService } from '../../llm/llm.service';
import { LlmProviderError, type LlmRequest } from '../../llm/llm.types';
import { createDefaultPromptRegistry, PROMPT_IDS } from '../../llm/prompts';
import { createLlmUsageRepository } from '../../llm/usage.repository';
import { orchestratorConfigFrom } from '../session.orchestrator';
import { createSessionsRepository } from '../sessions.repository';
import { createSessionsService } from '../sessions.service';
import { SESSION_TIMERS_QUEUE_NAME, startSessionTimers } from '../sessions.timers';

// F09-S7 — timers on a simulated clock: time warnings, inactivity pause / abandon, time up with a
// closing message, and the sweep the scheduled job runs. Everything goes through the service with
// an injected `now`, so no test waits for real time to pass.

const ctx = setupIntegration();
const MIN = 60_000;

function userText(req: LlmRequest): string {
  const last = req.messages.at(-1)!;
  return typeof last.content === 'string' ? last.content : '';
}

beforeEach(() => {
  ctx.llm.script(PROMPT_IDS.interviewerTurn, (req) => ({
    text: `[${/^Turn type: (\w+)$/m.exec(userText(req))![1]}]`,
  }));
  ctx.llm.script(PROMPT_IDS.answerSignal, {
    toolInput: { kind: 'ANSWER', needsFollowUp: false, followUpFocus: null },
  });
});

/** A started interview (opening written) on a clock that tests move forward with `at(minutes)`. */
async function interview(
  options: { durationMinutes?: number; sections?: number[]; logger?: Logger } = {},
) {
  const c = await consentedCandidate(ctx, {
    sections: options.sections ?? [2, 2],
    settings: { durationMinutes: options.durationMinutes ?? 30 },
  });
  const invite = await ctx.prisma.interviewInvite.findFirstOrThrow({
    where: { applicationId: c.application.id },
    orderBy: { createdAt: 'desc' },
  });
  const identity: CandidateIdentity = {
    orgId: c.org.id,
    applicationId: c.application.id,
    inviteId: invite.id,
    jobId: c.job.id,
  };
  const base = Date.now();
  let offset = 0;
  const clock = () => new Date(base + offset);
  const llm = createLlmService({
    provider: ctx.llm,
    registry: createDefaultPromptRegistry(),
    usage: createLlmUsageRepository(ctx.prisma),
    config: { llm: { ...ctx.config.llm, orgMonthlyTokenBudget: 0 } },
    logger: silentLogger,
  });
  const svc = createSessionsService({
    repository: createSessionsRepository(ctx.prisma),
    llm,
    logger: options.logger ?? silentLogger,
    config: orchestratorConfigFrom(ctx.config.sessions),
    now: clock,
  });
  const reply = async () => {
    for await (const chunk of svc.streamReply(identity)) void chunk;
  };
  await svc.start(identity);
  await reply(); // opening at t = 0
  const session = () =>
    ctx.prisma.interviewSession.findFirstOrThrow({
      where: { applicationId: c.application.id },
      include: {
        messages: { orderBy: { seq: 'asc' } },
        events: { orderBy: { createdAt: 'asc' } },
      },
    });
  const { id } = await session();
  return {
    ...c,
    identity,
    svc,
    reply,
    session,
    id,
    base,
    /** Moves the simulated clock to `minutes` after the opening. */
    at(minutes: number) {
      offset = minutes * MIN;
    },
    answer: (content: string) => svc.submitAnswer(identity, content),
    check: () => svc.checkSession(c.org.id, id),
  };
}

describe('time warnings', () => {
  it('sends the 5- and 1-minute warnings once each, when they fall due', async () => {
    const t = await interview({ durationMinutes: 10 });
    t.at(4);
    expect(await t.check()).toEqual([]);
    t.at(5);
    expect(await t.check()).toEqual(['TIME_WARNING']);
    expect(await t.check()).toEqual([]); // not repeated

    t.at(7); // the candidate answers (no inactivity pause; enough time left for a next question)
    await t.answer('An answer.');
    await t.reply();
    t.at(9);
    expect(await t.check()).toEqual(['TIME_WARNING']);

    const s = await t.session();
    expect(s.status).toBe('ACTIVE');
    const warnings = s.events.filter((e) => e.type === 'TIME_WARNING');
    expect(warnings.map((e) => [e.payload, e.createdAt.getTime() - t.base])).toEqual([
      [{ minutesLeft: 5 }, 5 * MIN],
      [{ minutesLeft: 1 }, 9 * MIN],
    ]);
  });

  it('after a missed check only the most urgent warning is sent', async () => {
    const t = await interview({ durationMinutes: 10 });
    t.at(7);
    await t.answer('An answer.');
    await t.reply();
    t.at(9.5);
    expect(await t.check()).toEqual(['TIME_WARNING']);
    expect(await t.check()).toEqual([]);
    const s = await t.session();
    expect(s.events.filter((e) => e.type === 'TIME_WARNING').map((e) => e.payload)).toEqual([
      { minutesLeft: 1 },
    ]);
  });
});

describe('inactivity', () => {
  it('pauses after 10 idle minutes and abandons after 30, as of the due times', async () => {
    const t = await interview();
    t.at(9.9);
    expect(await t.check()).toEqual([]);
    t.at(10.2);
    expect(await t.check()).toEqual(['PAUSE']);
    let s = await t.session();
    expect(s).toMatchObject({ status: 'PAUSED', activeSince: null, elapsedSeconds: 600 });
    const paused = s.events.find((e) => e.type === 'PAUSED')!;
    expect(paused.createdAt.getTime() - t.base).toBe(10 * MIN);
    expect(paused.payload).toEqual({ reason: 'INACTIVITY' });

    t.at(29);
    expect(await t.check()).toEqual([]);
    t.at(30.3);
    expect(await t.check()).toEqual(['ABANDON']);
    s = await t.session();
    expect(s).toMatchObject({ status: 'ABANDONED', endReason: 'INACTIVITY', elapsedSeconds: 600 });
    expect(s.endedAt!.getTime() - t.base).toBe(30 * MIN);
    expect(await t.check()).toEqual([]); // finished sessions are left alone
  });

  it('catches up on both at once when checks were missed (e.g. the worker was down)', async () => {
    const t = await interview();
    t.at(45);
    expect(await t.check()).toEqual(['PAUSE', 'ABANDON']);
    const s = await t.session();
    expect(s).toMatchObject({ status: 'ABANDONED', endReason: 'INACTIVITY', elapsedSeconds: 600 });
  });

  it('after missed checks, time up wins when the time ran out before the pause was due', async () => {
    const t = await interview({ durationMinutes: 10 });
    t.at(6);
    await t.answer('An answer.');
    await t.reply();
    t.at(40); // idle from minute 6: time ran out at 10.5, the pause was only due at 16
    expect(await t.check()).toEqual(['TIME_UP']);
    expect(await t.session()).toMatchObject({ status: 'COMPLETED', endReason: 'TIME_UP' });
  });

  it('an answer resets the inactivity clock', async () => {
    const t = await interview();
    t.at(8);
    await t.answer('Still here.');
    await t.reply();
    t.at(15);
    expect(await t.check()).toEqual([]);
    t.at(18);
    expect(await t.check()).toEqual(['PAUSE']);
  });

  it('a reply retried long after the answer applies the inactivity first (time away not charged)', async () => {
    const t = await interview();
    t.at(1);
    await t.answer('An answer.');
    t.at(15); // the reply stream failed; the candidate retries 14 minutes later
    await expect(t.reply()).rejects.toMatchObject({ details: { reason: 'SESSION_NOT_ACTIVE' } });
    expect(await t.session()).toMatchObject({ status: 'PAUSED', elapsedSeconds: 11 * 60 });

    // Reopening resumes with the banked time; the reply then goes through.
    await t.svc.start(t.identity);
    await t.reply();
    expect((await t.session()).messages.at(-1)!.content).toBe('[ASK_QUESTION]');
  });

  it('a reply retried after the abandon time finds the session ended', async () => {
    const t = await interview();
    t.at(1);
    await t.answer('An answer.');
    t.at(45);
    await expect(t.reply()).rejects.toMatchObject({ details: { reason: 'SESSION_ENDED' } });
    expect(await t.session()).toMatchObject({ status: 'ABANDONED', endReason: 'INACTIVITY' });
  });
});

describe('time up', () => {
  /** A 10-minute interview kept active by an answer at minute 6. */
  async function nearlyOver(logger?: Logger) {
    const t = await interview({ durationMinutes: 10, logger });
    t.at(6);
    await t.answer('An answer.');
    await t.reply();
    return t;
  }

  it('within the grace period only warns; after it, closes the interview with a message', async () => {
    const t = await nearlyOver();
    t.at(10.4); // 24 s past the duration, inside the 30 s grace
    expect(await t.check()).toEqual(['TIME_WARNING']);
    expect((await t.session()).status).toBe('ACTIVE');

    t.at(10.6);
    expect(await t.check()).toEqual(['TIME_UP']);
    const s = await t.session();
    expect(s).toMatchObject({ status: 'COMPLETED', endReason: 'TIME_UP', activeSince: null });
    expect(s.endedAt!.getTime() - t.base).toBe(10.6 * MIN);
    expect(s.elapsedSeconds).toBe(636);
    expect(s.messages.at(-1)).toMatchObject({
      role: 'INTERVIEWER',
      content: '[WRAP_UP]',
      templateQuestionId: null,
    });
    const closing = ctx.llm.calls.filter((c) => c.promptId === 'interviewer-turn').at(-1)!;
    expect(userText(closing)).toContain('The interview time is up.');

    expect(await t.check()).toEqual([]);
    await expect(t.answer('Too late.')).rejects.toMatchObject({
      details: { reason: 'SESSION_ENDED' },
    });
  });

  it('closes even when the candidate has just answered (the closing replaces the reply)', async () => {
    const t = await nearlyOver();
    t.at(10.3);
    await t.answer('A last-second answer.');
    t.at(10.6);
    expect(await t.check()).toEqual(['TIME_UP']);
    const s = await t.session();
    expect(s.messages.slice(-2).map((m) => [m.role, m.content])).toEqual([
      ['CANDIDATE', 'A last-second answer.'],
      ['INTERVIEWER', '[WRAP_UP]'],
    ]);
    await expect(t.reply()).rejects.toMatchObject({ details: { reason: 'SESSION_ENDED' } });
  });

  it('ends on time without a closing message when the model fails', async () => {
    const { logger, lines } = captureLogger();
    const t = await nearlyOver(logger);
    const before = (await t.session()).messages.length;
    ctx.llm.script(PROMPT_IDS.interviewerTurn, {
      error: new LlmProviderError('overloaded', 'busy', 529),
    });
    t.at(11);
    expect(await t.check()).toEqual(['TIME_UP']);
    const s = await t.session();
    expect(s).toMatchObject({ status: 'COMPLETED', endReason: 'TIME_UP', elapsedSeconds: 660 });
    expect(s.messages).toHaveLength(before);
    expect(
      lines.some((l) => l.msg === 'Closing message failed; ending the interview without it'),
    ).toBe(true);
    expect(JSON.stringify(lines)).not.toContain('An answer.');
  });
});

describe('sweep (the scheduled job)', () => {
  it('checks every running session across organisations, each in its own scope', async () => {
    const idle = await interview(); // org A: will be paused
    const busy = await interview({ durationMinutes: 15 }); // org B: will get the 5-minute warning
    const done = await interview({ sections: [1] }); // org C: completed, left alone
    await done.answer('My only answer.');
    await done.reply();
    expect((await done.session()).status).toBe('COMPLETED');
    expect(new Set([idle.org.id, busy.org.id, done.org.id]).size).toBe(3);

    // One shared clock: every session's clock is moved to the same point.
    for (const t of [idle, busy, done]) t.at(9.5);
    await busy.answer('Still here.');
    await busy.reply();
    for (const t of [idle, busy, done]) t.at(10.5);

    const result = await idle.svc.sweep();
    expect(result).toEqual({ checked: 2, actions: 2, failed: 0 });
    expect((await idle.session()).status).toBe('PAUSED');
    const b = await busy.session();
    expect(b.status).toBe('ACTIVE');
    expect(b.events.filter((e) => e.type === 'TIME_WARNING').map((e) => e.payload)).toEqual([
      { minutesLeft: 5 },
    ]);
    expect((await done.session()).events.filter((e) => e.type !== 'RECONNECT')).toEqual([]);
  });

  it('picks up PAUSED sessions only once they are due to be abandoned', async () => {
    const t = await interview();
    t.at(11);
    await t.check(); // paused
    t.at(20);
    expect(await t.svc.sweep()).toEqual({ checked: 0, actions: 0, failed: 0 });
    t.at(31);
    expect(await t.svc.sweep()).toEqual({ checked: 1, actions: 1, failed: 0 });
    expect((await t.session()).status).toBe('ABANDONED');
  });
});

describe('the BullMQ schedule (real Redis)', () => {
  const started: { close: () => Promise<void> }[] = [];
  afterEach(async () => {
    await Promise.all(started.splice(0).map((s) => s.close()));
  });

  it('runs the sweep repeatedly, one at a time, with a single schedule for many processes', async () => {
    let running = 0;
    let overlapped = false;
    const calls: number[] = [];
    const sweep = async () => {
      running += 1;
      if (running > 1) overlapped = true;
      calls.push(Date.now());
      await new Promise((resolve) => setTimeout(resolve, 500)); // slower than the interval
      running -= 1;
      return { checked: 0, actions: 0, failed: 0 };
    };
    // Two API processes starting the timers: still one schedule, never two sweeps at once.
    for (let i = 0; i < 2; i += 1) {
      const timers = startSessionTimers({
        redisUrl: ctx.redisUrl,
        redis: ctx.redis,
        intervalSeconds: 0.2,
        logger: silentLogger,
        sweep,
      });
      started.push(timers);
      await timers.ready;
    }
    await vi.waitFor(() => expect(calls.length).toBeGreaterThanOrEqual(3), { timeout: 10_000 });
    expect(overlapped).toBe(false);

    const queue = new Queue(SESSION_TIMERS_QUEUE_NAME, {
      connection: { url: ctx.redisUrl, maxRetriesPerRequest: null },
    });
    try {
      expect(await queue.getJobSchedulersCount()).toBe(1);
    } finally {
      await queue.close();
    }
  });
});
