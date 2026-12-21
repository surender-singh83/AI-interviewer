import { describe, expect, it } from 'vitest';

import { loginAgent } from '../../../test/auth-helpers';
import { createJob, createOrgWithTeam } from '../../../test/factories';
import { testConfig } from '../../../test/helpers';
import { setupIntegration } from '../../../test/integration/setup';

const base = testConfig();
const ctx = setupIntegration({ llm: { ...base.llm, orgMonthlyTokenBudget: 1_000 } });

describe('per-org budget (S10)', () => {
  it('blocks an over-cap organisation with a clear 402, other orgs unaffected', async () => {
    const { org, recruiter, admin } = await createOrgWithTeam(ctx.prisma);
    const job = await createJob(ctx.prisma, { orgId: org.id });
    await ctx.prisma.llmCall.create({
      data: {
        orgId: org.id,
        feature: 'skill-extraction',
        promptId: 'extract-skills',
        promptVersion: 1,
        model: 'claude-sonnet-5-5',
        inputTokens: 900,
        outputTokens: 100,
        latencyMs: 1,
        status: 'OK',
      },
    });
    ctx.llm.script('extract-skills', { toolInput: { skills: [] } });
    const agent = await loginAgent(ctx.app, recruiter.email);

    const res = await agent.post(`/api/v1/jobs/${job.id}/extract-skills`).expect(402);
    expect(res.body.error).toMatchObject({
      code: 'LLM_BUDGET_EXCEEDED',
      message: expect.stringMatching(/monthly AI usage limit/),
      details: { used: 1000, limit: 1000 },
    });
    expect(ctx.llm.calls).toHaveLength(0);

    const usage = await (await loginAgent(ctx.app, admin.email)).get('/api/v1/llm/usage');
    expect(usage.body.budget).toEqual({ limit: 1000, used: 1000, warning: true, exceeded: true });

    const fresh = await createOrgWithTeam(ctx.prisma);
    const freshJob = await createJob(ctx.prisma, { orgId: fresh.org.id });
    const freshAgent = await loginAgent(ctx.app, fresh.recruiter.email);
    await freshAgent.post(`/api/v1/jobs/${freshJob.id}/extract-skills`).expect(200);
  });
});
