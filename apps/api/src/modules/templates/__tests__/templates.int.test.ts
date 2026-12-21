import { templateStatusResponseSchema } from '@aiinterviewer/shared';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';

import { createApp, createJobHandlers, type AppDeps } from '../../../app';
import { createMemoryMailer } from '../../../lib/mailer';
import { createMemoryStorage } from '../../../lib/storage';
import { loginAgent } from '../../../test/auth-helpers';
import { createJob, createOrgWithTeam } from '../../../test/factories';
import { silentLogger } from '../../../test/helpers';
import { setupIntegration } from '../../../test/integration/setup';
import { interviewPlanOutput } from '../../llm/__tests__/fixtures/interview-plan';
import { PROMPT_IDS } from '../../llm/prompts';
import { createBullTemplateQueue, startTemplateWorker } from '../templates.queue';

// F08-S4 — generate endpoint (202) + status endpoint, with the memory queue and with real BullMQ.

const ctx = setupIntegration();

async function team() {
  const t = await createOrgWithTeam(ctx.prisma);
  const job = await createJob(ctx.prisma, {
    orgId: t.org.id,
    skills: [
      { name: 'TypeScript', weight: 5, mustHave: true },
      { name: 'PostgreSQL', weight: 4, mustHave: true },
      { name: 'System design', weight: 4 },
      { name: 'Communication', weight: 3, category: 'BEHAVIORAL' },
    ],
    settings: { durationMinutes: 30, maxQuestions: 8 },
  });
  return {
    ...t,
    job,
    recruiterAgent: await loginAgent(ctx.app, t.recruiter.email),
    viewerAgent: await loginAgent(ctx.app, t.viewer.email),
  };
}

const generatePath = (jobId: string) => `/api/v1/jobs/${jobId}/templates/generate`;
const statusPath = (id: string) => `/api/v1/templates/${id}/status`;

describe('POST /jobs/:jobId/templates/generate + GET /templates/:id/status (S4)', () => {
  it('returns 202 GENERATING, then the status becomes DRAFT when the worker is done', async () => {
    const { job, recruiterAgent, viewerAgent } = await team();
    ctx.llm.script(PROMPT_IDS.interviewPlan, { toolInput: interviewPlanOutput });

    const res = await recruiterAgent.post(generatePath(job.id)).expect(202);
    const started = templateStatusResponseSchema.parse(res.body);
    expect(started).toMatchObject({ jobId: job.id, version: 1, status: 'GENERATING' });
    expect(res.headers.location).toBe(statusPath(started.id));
    expect(ctx.llm.calls).toHaveLength(0); // nothing runs in the request cycle

    await ctx.runQueuedJobs();

    // Every signed-in role can poll.
    const done = await viewerAgent.get(statusPath(started.id)).expect(200);
    expect(templateStatusResponseSchema.parse(done.body)).toMatchObject({
      id: started.id,
      status: 'DRAFT',
      errorCode: null,
    });
  });

  it('reports FAILED with an error code when generation fails', async () => {
    const { job, recruiterAgent } = await team();
    ctx.llm.script(PROMPT_IDS.interviewPlan, { toolInput: { sections: [], rubric: [] } });

    const { body } = await recruiterAgent.post(generatePath(job.id)).expect(202);
    await ctx.runQueuedJobs();

    const res = await recruiterAgent.get(statusPath(body.id)).expect(200);
    expect(res.body).toMatchObject({ status: 'FAILED', errorCode: 'AI_UNUSABLE_ANSWER' });
  });

  it('answers 409 while a generation for the job is running', async () => {
    const { job, recruiterAgent } = await team();
    await recruiterAgent.post(generatePath(job.id)).expect(202);

    const res = await recruiterAgent.post(generatePath(job.id)).expect(409);
    expect(res.body.error.message).toMatch(/already being generated/);
  });

  it('answers 409 for a job without skills', async () => {
    const { org, recruiterAgent } = await team();
    const empty = await createJob(ctx.prisma, { orgId: org.id, skills: [] });
    await recruiterAgent.post(generatePath(empty.id)).expect(409);
  });

  it('requires sign-in, and ADMIN or RECRUITER to generate', async () => {
    const { job, viewerAgent } = await team();
    await request(ctx.app).post(generatePath(job.id)).expect(401);
    await request(ctx.app).get(statusPath(job.id)).expect(401);
    await viewerAgent.post(generatePath(job.id)).expect(403);
    expect(ctx.templateQueue.jobs).toHaveLength(0);
  });

  it('validates ids', async () => {
    const { recruiterAgent } = await team();
    await recruiterAgent.post(generatePath('not-a-uuid')).expect(400);
    await recruiterAgent.get(statusPath('not-a-uuid')).expect(400);
  });

  it('hides other organisations’ jobs and templates (cross-tenant → 404)', async () => {
    const a = await team();
    const b = await team();
    const { body } = await a.recruiterAgent.post(generatePath(a.job.id)).expect(202);

    await b.recruiterAgent.post(generatePath(a.job.id)).expect(404);
    await b.recruiterAgent.get(statusPath(body.id)).expect(404);
  });
});

describe('with the real BullMQ queue and worker (S4 check)', () => {
  // Created inside the test: ctx.redisUrl is only known once setupIntegration's beforeAll ran.
  let queue: ReturnType<typeof createBullTemplateQueue> | undefined;
  let worker: { close: () => Promise<void> } | undefined;

  afterAll(async () => {
    await worker?.close();
    await queue?.close();
  });

  it('API returns 202 and the worker moves the template to DRAFT', async () => {
    queue = createBullTemplateQueue(ctx.redisUrl);
    const deps: AppDeps = {
      config: ctx.config,
      logger: silentLogger,
      prisma: ctx.prisma,
      redis: ctx.redis,
      mailer: createMemoryMailer(),
      storage: createMemoryStorage(),
      llmProvider: ctx.llm,
      templateQueue: queue,
      evaluationQueue: ctx.evaluationQueue,
    };
    const app = createApp(deps);
    worker = startTemplateWorker({
      redisUrl: ctx.redisUrl,
      concurrency: 1,
      logger: silentLogger,
      handle: createJobHandlers(deps).templateGeneration,
    });
    const { org, recruiter } = await createOrgWithTeam(ctx.prisma);
    const job = await createJob(ctx.prisma, {
      orgId: org.id,
      skills: [
        { name: 'TypeScript', weight: 5, mustHave: true },
        { name: 'PostgreSQL', weight: 4, mustHave: true },
        { name: 'System design', weight: 4 },
        { name: 'Communication', weight: 3, category: 'BEHAVIORAL' },
      ],
      settings: { durationMinutes: 30, maxQuestions: 8 },
    });
    ctx.llm.script(PROMPT_IDS.interviewPlan, { toolInput: interviewPlanOutput });
    const agent = await loginAgent(app, recruiter.email);

    const { body } = await agent.post(generatePath(job.id)).expect(202);
    expect(body.status).toBe('GENERATING');

    let status = body.status as string;
    for (let i = 0; i < 100 && status === 'GENERATING'; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      status = (await agent.get(statusPath(body.id)).expect(200)).body.status;
    }
    expect(status).toBe('DRAFT');
  });
});
