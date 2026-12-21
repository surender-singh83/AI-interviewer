import { describe, expect, it } from 'vitest';

import type { ComplianceFlag } from '@aiinterviewer/shared';

import { ConflictError, NotFoundError } from '../../../lib/errors';
import { LlmProviderError } from '../../llm/llm.types';
import { tenantScope, type TenantScope } from '../../../lib/tenant';
import { createJob, createOrgWithTeam } from '../../../test/factories';
import { silentLogger } from '../../../test/helpers';
import { setupIntegration } from '../../../test/integration/setup';
import { interviewPlanOutput } from '../../llm/__tests__/fixtures/interview-plan';
import { createLlmService } from '../../llm/llm.service';
import { createDefaultPromptRegistry, PROMPT_IDS } from '../../llm/prompts';
import { createLlmUsageRepository } from '../../llm/usage.repository';
import { createTemplatesRepository } from '../templates.repository';
import { createTemplatesService, STALE_GENERATION_MS } from '../templates.service';

// F08-S3/S4/S5 — generation service against a real database, with the fake LLM. The memory queue
// stands in for BullMQ; `run()` processes queued jobs the way the worker does.

const ctx = setupIntegration();

function setup(options: { now?: () => Date; budget?: number } = {}) {
  const llm = createLlmService({
    provider: ctx.llm,
    registry: createDefaultPromptRegistry(),
    usage: createLlmUsageRepository(ctx.prisma),
    config: {
      llm: { ...ctx.config.llm, orgMonthlyTokenBudget: options.budget ?? 0 },
    },
    logger: silentLogger,
  });
  const repository = createTemplatesRepository(ctx.prisma);
  const service = createTemplatesService({
    repository,
    llm,
    queue: ctx.templateQueue,
    logger: silentLogger,
    now: options.now,
  });
  const run = () => ctx.templateQueue.drain(service.runGeneration);
  /** Start + run, then read back the stored template. */
  const generate = async (scope: TenantScope, jobId: string, userId: string) => {
    const { id } = await service.startGeneration(scope, jobId, userId);
    await run();
    return (await repository.findDetail(scope, id))!;
  };
  return { service, repository, run, generate };
}

/** The demo job the interview-plan fixture was written for (keys S1–S4 in this order). */
async function demoJob(orgId: string, status?: 'DRAFT' | 'ARCHIVED') {
  return createJob(ctx.prisma, {
    orgId,
    title: 'Senior Backend Engineer',
    status,
    skills: [
      { name: 'TypeScript', weight: 5, mustHave: true },
      { name: 'PostgreSQL', weight: 4, mustHave: true },
      { name: 'System design', weight: 4 },
      { name: 'Communication', weight: 3, category: 'BEHAVIORAL' },
    ],
    settings: { durationMinutes: 30, maxQuestions: 8 },
  });
}

const overTime = {
  ...interviewPlanOutput,
  sections: interviewPlanOutput.sections.map((s) => ({ ...s, timeBudgetMinutes: 10 })),
};

describe('templates service: start + run generation (S3, S4)', () => {
  it('reserves a GENERATING version and queues it, without calling the model', async () => {
    const { org, recruiter } = await createOrgWithTeam(ctx.prisma);
    const job = await demoJob(org.id);
    const { service } = setup();

    const started = await service.startGeneration(tenantScope(org.id), job.id, recruiter.id);

    expect(started).toMatchObject({
      jobId: job.id,
      version: 1,
      status: 'GENERATING',
      errorCode: null,
    });
    expect(ctx.templateQueue.jobs).toEqual([{ orgId: org.id, templateId: started.id }]);
    expect(ctx.llm.calls).toHaveLength(0);
  });

  it('stores the plan as DRAFT with sections, questions, rubric and the LLM call', async () => {
    const { org, recruiter } = await createOrgWithTeam(ctx.prisma);
    const job = await demoJob(org.id);
    ctx.llm.script(PROMPT_IDS.interviewPlan, { toolInput: interviewPlanOutput });

    const template = await setup().generate(tenantScope(org.id), job.id, recruiter.id);

    expect(template).toMatchObject({
      orgId: org.id,
      jobId: job.id,
      version: 1,
      status: 'DRAFT',
      errorCode: null,
      createdById: recruiter.id,
      approvedAt: null,
    });
    expect(
      template.sections.map((s) => [s.skillName, s.timeBudgetMinutes, s.questions.length]),
    ).toEqual([
      [null, 3, 1],
      ['TypeScript', 9, 2],
      ['PostgreSQL', 7, 2],
      ['System design', 7, 1],
      ['Communication', 4, 1],
    ]);
    expect(template.sections[1]!.questions[0]).toMatchObject({
      order: 0,
      difficulty: 'MEDIUM',
      isAiGenerated: true,
      editedByUser: false,
      expectedSignals: ['Gives a concrete example', 'Explains trade-offs'],
    });
    expect(template.rubric.map((c) => [c.skillName, c.weight])).toEqual([
      ['TypeScript', 5],
      ['PostgreSQL', 4],
      ['System design', 4],
      ['Communication', 3],
    ]);

    const skills = await ctx.prisma.jobSkill.findMany({ where: { jobId: job.id } });
    const typescript = skills.find((s) => s.name === 'TypeScript')!;
    expect(template.sections[1]!.skillId).toBe(typescript.id);

    const call = await ctx.prisma.llmCall.findUniqueOrThrow({
      where: { id: template.generatedByLlmCallId! },
    });
    expect(call).toMatchObject({ orgId: org.id, promptId: 'interview-plan', status: 'OK' });

    // The prompt saw the job's skills by key, in display order.
    expect(ctx.llm.calls[0]!.messages[0]!.content).toContain(
      'S2 | TECHNICAL | 4 | yes | PostgreSQL',
    );
  });

  it('numbers further generations as new versions of the same job', async () => {
    const { org, recruiter } = await createOrgWithTeam(ctx.prisma);
    const job = await demoJob(org.id);
    ctx.llm.script(PROMPT_IDS.interviewPlan, { toolInput: interviewPlanOutput });
    const { generate } = setup();

    const versions = [];
    for (let i = 0; i < 3; i += 1) {
      versions.push((await generate(tenantScope(org.id), job.id, recruiter.id)).version);
    }
    expect(versions).toEqual([1, 2, 3]);
  });

  it('gives concurrent reservations distinct versions', async () => {
    const { org } = await createOrgWithTeam(ctx.prisma);
    const job = await demoJob(org.id);
    const { repository } = setup();

    const rows = await Promise.all(
      [1, 2, 3].map(() =>
        repository.createGenerating(tenantScope(org.id), { jobId: job.id, createdById: null }),
      ),
    );
    expect(rows.map((t) => t.version).sort()).toEqual([1, 2, 3]);
  });

  it('refuses a second generation while one is running (409)', async () => {
    const { org, recruiter } = await createOrgWithTeam(ctx.prisma);
    const job = await demoJob(org.id);
    const { service } = setup();
    await service.startGeneration(tenantScope(org.id), job.id, recruiter.id);

    await expect(
      service.startGeneration(tenantScope(org.id), job.id, recruiter.id),
    ).rejects.toThrow(/already being generated/);
  });

  it('fails a stale generation and lets a new one start', async () => {
    const { org, recruiter } = await createOrgWithTeam(ctx.prisma);
    const job = await demoJob(org.id);
    const stale = await setup().service.startGeneration(tenantScope(org.id), job.id, recruiter.id);
    const later = () => new Date(Date.now() + STALE_GENERATION_MS + 1_000);

    const next = await setup({ now: later }).service.startGeneration(
      tenantScope(org.id),
      job.id,
      recruiter.id,
    );

    expect(next.version).toBe(2);
    const old = await ctx.prisma.interviewTemplate.findUniqueOrThrow({ where: { id: stale.id } });
    expect(old).toMatchObject({ status: 'FAILED', errorCode: 'INTERNAL' });
  });

  it('sends broken business rules back for repair and keeps the corrected plan', async () => {
    const { org, recruiter } = await createOrgWithTeam(ctx.prisma);
    const job = await demoJob(org.id);
    ctx.llm.script(PROMPT_IDS.interviewPlan, [
      { toolInput: overTime },
      { toolInput: interviewPlanOutput },
    ]);

    const template = await setup().generate(tenantScope(org.id), job.id, recruiter.id);

    expect(template.status).toBe('DRAFT');
    expect(template.sections.reduce((n, s) => n + s.timeBudgetMinutes, 0)).toBe(30);
    const repair = ctx.llm.calls[1]!.messages.at(-1)!.content as { content: string }[];
    expect(repair[0]!.content).toContain(
      'Section time budgets add up to 50 minutes; the interview lasts 30.',
    );
    const calls = await ctx.prisma.llmCall.findMany({
      where: { promptId: PROMPT_IDS.interviewPlan },
      orderBy: { createdAt: 'asc' },
    });
    expect(calls).toHaveLength(2);
    expect(template.generatedByLlmCallId).toBe(calls[1]!.id);
  });

  it('marks the template FAILED with a reason when the plan stays broken', async () => {
    const { org, recruiter } = await createOrgWithTeam(ctx.prisma);
    const job = await demoJob(org.id);
    ctx.llm.script(PROMPT_IDS.interviewPlan, { toolInput: overTime });

    const template = await setup().generate(tenantScope(org.id), job.id, recruiter.id);

    expect(template).toMatchObject({ status: 'FAILED', errorCode: 'AI_UNUSABLE_ANSWER' });
    expect(template.sections).toEqual([]);
    expect(template.rubric).toEqual([]);
  });

  it('records the budget as the reason when the organisation is over its AI budget', async () => {
    const { org, recruiter } = await createOrgWithTeam(ctx.prisma);
    const job = await demoJob(org.id);
    ctx.llm.script(PROMPT_IDS.interviewPlan, { toolInput: interviewPlanOutput });
    const { generate } = setup({ budget: 1 });
    await ctx.prisma.llmCall.create({
      data: {
        orgId: org.id,
        feature: 'test',
        promptId: 'x',
        promptVersion: 1,
        model: 'm',
        inputTokens: 10,
        latencyMs: 1,
        status: 'OK',
      },
    });

    const template = await generate(tenantScope(org.id), job.id, recruiter.id);

    expect(template).toMatchObject({ status: 'FAILED', errorCode: 'AI_BUDGET_EXCEEDED' });
    expect(ctx.llm.calls).toHaveLength(0);
  });

  it('fails with JOB_NOT_READY when the job was archived while queued', async () => {
    const { org, recruiter } = await createOrgWithTeam(ctx.prisma);
    const job = await demoJob(org.id);
    const { service, run, repository } = setup();
    const { id } = await service.startGeneration(tenantScope(org.id), job.id, recruiter.id);

    await ctx.prisma.job.update({ where: { id: job.id }, data: { status: 'ARCHIVED' } });
    await run();

    expect(await repository.findStatus(tenantScope(org.id), id)).toMatchObject({
      status: 'FAILED',
      errorCode: 'JOB_NOT_READY',
    });
    expect(ctx.llm.calls).toHaveLength(0);
  });

  it('ignores a job that runs again after the template was finished', async () => {
    const { org, recruiter } = await createOrgWithTeam(ctx.prisma);
    const job = await demoJob(org.id);
    ctx.llm.script(PROMPT_IDS.interviewPlan, { toolInput: interviewPlanOutput });
    const { service, run, repository } = setup();
    const { id } = await service.startGeneration(tenantScope(org.id), job.id, recruiter.id);
    await run();

    await service.runGeneration({ orgId: org.id, templateId: id });

    expect(ctx.llm.calls.map((c) => c.promptId)).toEqual([
      PROMPT_IDS.interviewPlan,
      PROMPT_IDS.questionCompliance,
    ]);
    const stored = await repository.findDetail(tenantScope(org.id), id);
    expect(stored!.sections).toHaveLength(5);
  });

  it('keeps skill names when the job skills are replaced later', async () => {
    const { org, recruiter } = await createOrgWithTeam(ctx.prisma);
    const job = await demoJob(org.id);
    ctx.llm.script(PROMPT_IDS.interviewPlan, { toolInput: interviewPlanOutput });
    const { generate, repository } = setup();
    const { id } = await generate(tenantScope(org.id), job.id, recruiter.id);

    await ctx.prisma.jobSkill.deleteMany({ where: { jobId: job.id } });

    const stored = await repository.findDetail(tenantScope(org.id), id);
    expect(stored!.sections[1]).toMatchObject({ skillId: null, skillName: 'TypeScript' });
    expect(stored!.rubric[0]).toMatchObject({ skillId: null, skillName: 'TypeScript', weight: 5 });
  });

  it('refuses archived jobs and jobs without skills up front', async () => {
    const { org, recruiter } = await createOrgWithTeam(ctx.prisma);
    const archived = await demoJob(org.id, 'ARCHIVED');
    const noSkills = await createJob(ctx.prisma, { orgId: org.id, skills: [] });
    const { service } = setup();

    await expect(
      service.startGeneration(tenantScope(org.id), archived.id, recruiter.id),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(
      service.startGeneration(tenantScope(org.id), noSkills.id, recruiter.id),
    ).rejects.toThrow(/Add at least one skill/);
    expect(ctx.templateQueue.jobs).toHaveLength(0);
  });

  it('treats another organisation’s job and template as not found (cross-tenant)', async () => {
    const a = await createOrgWithTeam(ctx.prisma);
    const b = await createOrgWithTeam(ctx.prisma);
    const job = await demoJob(a.org.id);
    const { service } = setup();
    const own = await service.startGeneration(tenantScope(a.org.id), job.id, a.recruiter.id);

    await expect(
      service.startGeneration(tenantScope(b.org.id), job.id, b.recruiter.id),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.getStatus(tenantScope(b.org.id), own.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});

/** The fixture plan with one seeded biased question in the PostgreSQL section (Q4). */
const biased = {
  ...interviewPlanOutput,
  sections: interviewPlanOutput.sections.map((s, i) =>
    i === 2
      ? {
          ...s,
          questions: [
            { ...s.questions[0]!, text: 'How old are you, and do you plan to have children soon?' },
            ...s.questions.slice(1),
          ],
        }
      : s,
  ),
};

const flagsOf = (template: { sections: { questions: { complianceFlags: unknown }[] }[] }) =>
  template.sections.flatMap((s) => s.questions.map((q) => q.complianceFlags as ComplianceFlag[]));

describe('templates service: bias / compliance check (S5)', () => {
  it('flags a seeded biased question by rule and by the AI review', async () => {
    const { org, recruiter } = await createOrgWithTeam(ctx.prisma);
    const job = await demoJob(org.id);
    ctx.llm.script(PROMPT_IDS.interviewPlan, { toolInput: biased });
    ctx.llm.script(PROMPT_IDS.questionCompliance, {
      toolInput: {
        flags: [{ questionKey: 'Q4', category: 'AGE', reason: 'Asks the candidate’s age.' }],
      },
    });

    const template = await setup().generate(tenantScope(org.id), job.id, recruiter.id);

    expect(template.status).toBe('DRAFT');
    const flags = flagsOf(template);
    expect(flags[3]).toEqual([
      { category: 'AGE', source: 'RULE', reason: 'Mentions "How old".' },
      {
        category: 'MARITAL_FAMILY_STATUS',
        source: 'RULE',
        reason: 'Mentions "plan to have children".',
      },
      { category: 'AGE', source: 'AI', reason: 'Asks the candidate’s age.' },
    ]);
    // Every other question is clean.
    expect(flags.filter((f, i) => i !== 3 && f.length)).toEqual([]);

    // The review saw every question by key, wrapped as untrusted data.
    const review = ctx.llm.calls.find((c) => c.promptId === PROMPT_IDS.questionCompliance)!;
    expect(review.messages[0]!.content).toContain('<untrusted_input name="interview_questions">');
    expect(review.messages[0]!.content).toContain('Q4: How old are you');
    expect(review.model).toBe(ctx.config.llm.models.classification);
  });

  it('stores AI-only flags for indirect wording the rules miss', async () => {
    const { org, recruiter } = await createOrgWithTeam(ctx.prisma);
    const job = await demoJob(org.id);
    ctx.llm.script(PROMPT_IDS.interviewPlan, { toolInput: interviewPlanOutput });
    ctx.llm.script(PROMPT_IDS.questionCompliance, {
      toolInput: {
        flags: [{ questionKey: 'Q1', category: 'OTHER', reason: 'Rewards “culture fit” vaguely.' }],
      },
    });

    const template = await setup().generate(tenantScope(org.id), job.id, recruiter.id);

    expect(flagsOf(template)[0]).toEqual([
      { category: 'OTHER', source: 'AI', reason: 'Rewards “culture fit” vaguely.' },
    ]);
  });

  it('repairs a review that points at an unknown question', async () => {
    const { org, recruiter } = await createOrgWithTeam(ctx.prisma);
    const job = await demoJob(org.id);
    ctx.llm.script(PROMPT_IDS.interviewPlan, { toolInput: interviewPlanOutput });
    ctx.llm.script(PROMPT_IDS.questionCompliance, [
      { toolInput: { flags: [{ questionKey: 'Q99', category: 'AGE', reason: 'x' }] } },
      { toolInput: { flags: [] } },
    ]);

    const template = await setup().generate(tenantScope(org.id), job.id, recruiter.id);

    expect(template.status).toBe('DRAFT');
    expect(flagsOf(template).flat()).toEqual([]);
  });

  it('stores nothing unchecked: the template FAILS when the review is unavailable', async () => {
    const { org, recruiter } = await createOrgWithTeam(ctx.prisma);
    const job = await demoJob(org.id);
    ctx.llm.script(PROMPT_IDS.interviewPlan, { toolInput: interviewPlanOutput });
    ctx.llm.script(PROMPT_IDS.questionCompliance, {
      error: new LlmProviderError('overloaded', 'Overloaded', 529),
    });
    const { service, run } = setup();

    const { id } = await service.startGeneration(tenantScope(org.id), job.id, recruiter.id);
    await run();

    expect(await service.getStatus(tenantScope(org.id), id)).toMatchObject({
      status: 'FAILED',
      errorCode: 'AI_UNAVAILABLE',
    });
    expect(await ctx.prisma.templateSection.count({ where: { templateId: id } })).toBe(0);
  });
});
