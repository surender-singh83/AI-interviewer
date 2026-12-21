import { randomUUID } from 'node:crypto';

import { CONSENT_VERSION, SESSION_CONNECTION_HEADER } from '@aiinterviewer/shared';
import request from 'supertest';

import { loginAgent } from './auth-helpers';
import { createApplication, createJob, createOrgWithTeam, createTemplate } from './factories';
import type { IntegrationContext } from './integration/setup';

/**
 * A candidate holding a live session cookie (F13-S4): open job with an approved template, invite
 * sent by a recruiter, consent given. `agent` carries the `aii_candidate` cookie and one browser
 * tab's connection id (`connectionId`, header `x-interview-connection`). Demo data only.
 */
export async function consentedCandidate(
  ctx: IntegrationContext,
  options: {
    /** Questions per template section (default `[1, 2]`: 3 questions in 2 sections). */
    sections?: number[];
    settings?: { durationMinutes?: number; maxQuestions?: number; allowFollowUps?: boolean };
  } = {},
) {
  const team = await createOrgWithTeam(ctx.prisma);
  const job = await createJob(ctx.prisma, {
    orgId: team.org.id,
    status: 'OPEN',
    title: 'QA Lead',
    settings: options.settings,
  });
  const template = await createTemplate(ctx.prisma, {
    orgId: team.org.id,
    jobId: job.id,
    sections: options.sections ?? [1, 2],
  });
  const application = await createApplication(ctx.prisma, { orgId: team.org.id, jobId: job.id });
  const recruiterAgent = await loginAgent(ctx.app, team.recruiter.email);
  await recruiterAgent.post(`/api/v1/applications/${application.id}/invite`).expect(200);
  const token = /\/interview\/([A-Za-z0-9_-]+)/.exec(ctx.mail.at(-1)!.text)![1]!;

  const agent = request.agent(ctx.app);
  const consent = await agent
    .post(`/api/v1/public/invites/${token}/consent`)
    .send({ consentVersion: CONSENT_VERSION, accepted: true })
    .expect(201);
  // For clients other than `agent` (raw HTTP in the SSE tests): "name=value" of the session cookie.
  const setCookie = [consent.headers['set-cookie'] ?? []].flat();
  const cookie = setCookie.find((c) => c.startsWith('aii_candidate='))!.split(';')[0]!;

  // One browser tab (F09-S8): every request from `agent` names the same connection.
  const connectionId = randomUUID();
  agent.set(SESSION_CONNECTION_HEADER, connectionId);

  return { ...team, job, template, application, recruiterAgent, agent, cookie, connectionId };
}
