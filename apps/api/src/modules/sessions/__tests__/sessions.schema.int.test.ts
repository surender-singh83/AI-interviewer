import { describe, expect, it } from 'vitest';

import {
  SESSION_END_REASONS,
  SESSION_EVENT_TYPES,
  SESSION_MESSAGE_ROLES,
  SESSION_STATUSES,
} from '@aiinterviewer/shared';

import {
  SessionEndReason,
  SessionEventType,
  SessionMessageRole,
  SessionStatus,
} from '../../../generated/prisma/enums';
import {
  createApplication,
  createInterviewSession,
  createJob,
  createOrgWithTeam,
  createTemplate,
} from '../../../test/factories';
import { setupIntegration } from '../../../test/integration/setup';

// F09-S1 — session tables: constraints and delete behaviour against a real database.

const ctx = setupIntegration();

async function seed() {
  const { org } = await createOrgWithTeam(ctx.prisma);
  const job = await createJob(ctx.prisma, { orgId: org.id, title: 'Backend Engineer' });
  const template = await createTemplate(ctx.prisma, { orgId: org.id, jobId: job.id });
  const application = await createApplication(ctx.prisma, {
    orgId: org.id,
    jobId: job.id,
    status: 'INVITED',
  });
  const session = await createInterviewSession(ctx.prisma, {
    orgId: org.id,
    applicationId: application.id,
    templateId: template.id,
  });
  return { org, job, template, application, session };
}

describe('session enums', () => {
  it('shared constants match the Prisma enums', () => {
    expect([...SESSION_STATUSES]).toEqual(Object.values(SessionStatus));
    expect([...SESSION_END_REASONS]).toEqual(Object.values(SessionEndReason));
    expect([...SESSION_MESSAGE_ROLES]).toEqual(Object.values(SessionMessageRole));
    expect([...SESSION_EVENT_TYPES]).toEqual(Object.values(SessionEventType));
  });
});

describe('session schema (F09-S1)', () => {
  it('creates a NOT_STARTED session with zeroed timing', async () => {
    const { session } = await seed();
    expect(session).toMatchObject({
      status: 'NOT_STARTED',
      elapsedSeconds: 0,
      nextSeq: 1,
      startedAt: null,
      activeSince: null,
      endReason: null,
    });
  });

  it('allows one session per invite, but a new invite can start another attempt', async () => {
    const { org, template, application, session } = await seed();
    await expect(
      createInterviewSession(ctx.prisma, {
        orgId: org.id,
        applicationId: application.id,
        templateId: template.id,
        inviteId: session.inviteId,
      }),
    ).rejects.toMatchObject({ code: 'P2002' });

    const second = await createInterviewSession(ctx.prisma, {
      orgId: org.id,
      applicationId: application.id,
      templateId: template.id,
    });
    expect(second.id).not.toBe(session.id);
  });

  it('keeps message seq unique per session', async () => {
    const { session } = await seed();
    const message = { sessionId: session.id, seq: 1, role: 'INTERVIEWER' as const, content: 'Hi' };
    await ctx.prisma.sessionMessage.create({ data: message });
    await expect(ctx.prisma.sessionMessage.create({ data: message })).rejects.toMatchObject({
      code: 'P2002',
    });
  });

  it('stores events with a JSON payload', async () => {
    const { session } = await seed();
    const event = await ctx.prisma.sessionEvent.create({
      data: { sessionId: session.id, type: 'TIME_WARNING', payload: { minutesLeft: 5 } },
    });
    expect(event.payload).toEqual({ minutesLeft: 5 });
  });

  it('erasing the application removes the session, transcript and events', async () => {
    const { application, session } = await seed();
    await ctx.prisma.sessionMessage.create({
      data: { sessionId: session.id, seq: 1, role: 'CANDIDATE', content: 'An answer' },
    });
    await ctx.prisma.sessionEvent.create({ data: { sessionId: session.id, type: 'PASTE' } });

    await ctx.prisma.application.delete({ where: { id: application.id } });

    expect(await ctx.prisma.interviewSession.count({ where: { id: session.id } })).toBe(0);
    expect(await ctx.prisma.sessionMessage.count({ where: { sessionId: session.id } })).toBe(0);
    expect(await ctx.prisma.sessionEvent.count({ where: { sessionId: session.id } })).toBe(0);
  });

  it('refuses to delete a template that sessions use, but a job delete cascades both', async () => {
    const { job, template, session } = await seed();
    await expect(
      ctx.prisma.interviewTemplate.delete({ where: { id: template.id } }),
    ).rejects.toBeTruthy();

    await ctx.prisma.job.delete({ where: { id: job.id } });
    expect(await ctx.prisma.interviewSession.count({ where: { id: session.id } })).toBe(0);
    expect(await ctx.prisma.interviewTemplate.count({ where: { id: template.id } })).toBe(0);
  });

  it('keeps LLM usage rows when a session is deleted (link set to null)', async () => {
    const { org, application, session } = await seed();
    const call = await ctx.prisma.llmCall.create({
      data: {
        orgId: org.id,
        feature: 'interview',
        promptId: 'interviewer-turn',
        promptVersion: 1,
        model: 'test-model',
        latencyMs: 10,
        status: 'OK',
        interviewSessionId: session.id,
      },
    });

    await ctx.prisma.application.delete({ where: { id: application.id } });

    const after = await ctx.prisma.llmCall.findUnique({ where: { id: call.id } });
    expect(after?.interviewSessionId).toBeNull();
  });
});
