import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { checkPlan } from '../../templates/templates.plan';
import { silentLogger, testConfig } from '../../../test/helpers';
import { LlmUnavailableError } from '../llm.errors';
import { createDemoLlmProvider } from '../llm.demo';
import { createLlmService } from '../llm.service';
import { createPromptRegistry, definePrompt } from '../prompt.registry';
import { ALL_PROMPTS, PROMPT_IDS } from '../prompts';
import type { ExtractSkillsInput, ExtractSkillsOutput } from '../prompts/extract-skills/v1';
import type { InterviewPlanInput, InterviewPlanOutput } from '../prompts/interview-plan/v1';
import type { LlmUsageRepository } from '../usage.repository';

import { interviewPlanInput } from './fixtures/interview-plan';

// LLM_PROVIDER=demo: canned answers must pass the same validation as real ones.

const ctx = { orgId: '00000000-0000-4000-8000-000000000001' };
const unknownPrompt = definePrompt<{ x: string }>({
  id: 'not-in-demo',
  version: 1,
  model: 'generation',
  feature: 'test',
  maxTokens: 10,
  inputSchema: z.object({ x: z.string() }),
  system: 'x',
  buildUser: (i) => i.x,
});

function setup() {
  const usage: LlmUsageRepository = {
    record: vi.fn(async () => {}),
    tokensSince: vi.fn(async () => 0),
  };
  return createLlmService({
    provider: createDemoLlmProvider({ delayMs: 0 }),
    registry: createPromptRegistry([...ALL_PROMPTS, unknownPrompt] as never[]),
    usage,
    config: { llm: testConfig().llm },
    logger: silentLogger,
  });
}

async function plan(input: InterviewPlanInput) {
  const { data, repaired } = await setup().generateStructured<
    InterviewPlanInput,
    InterviewPlanOutput
  >(ctx, PROMPT_IDS.interviewPlan, input, { check: (p) => checkPlan(p, input) });
  return { data, repaired };
}

describe('demo LLM provider', () => {
  it('generates an interview plan that passes the schema and the plan rules', async () => {
    const { data, repaired } = await plan(interviewPlanInput);
    expect(repaired).toBe(false);
    expect(data.sections.map((s) => s.skillKey)).toEqual(['S1', 'S2', 'S3', 'S4']);
    expect(data.rubric).toHaveLength(4);
    expect(checkPlan(data, interviewPlanInput)).toEqual([]);
  });

  it('keeps within a tight question cap and leaves follow-ups out when disabled', async () => {
    const input: InterviewPlanInput = {
      ...interviewPlanInput,
      skills: Array.from({ length: 6 }, (_, i) => ({
        key: `S${i + 1}`,
        name: `Skill ${i + 1}`,
        category: 'TECHNICAL' as const,
        weight: i === 5 ? 5 : 2,
        mustHave: i === 0,
      })),
      settings: {
        ...interviewPlanInput.settings,
        durationMinutes: 10,
        maxQuestions: 3,
        allowFollowUps: false,
      },
    };
    const { data, repaired } = await plan(input);
    expect(repaired).toBe(false);
    // The must-have and the heaviest skill make the cut, in the job's order.
    expect(data.sections.map((s) => s.skillKey)).toEqual(['S1', 'S2', 'S6']);
    expect(data.sections.flatMap((s) => s.questions.flatMap((q) => q.followUpHints))).toEqual([]);
  });

  it('suggests sample skills the job does not already have', async () => {
    const { data } = await setup().generateStructured<ExtractSkillsInput, ExtractSkillsOutput>(
      ctx,
      PROMPT_IDS.extractSkills,
      {
        title: 'Support Engineer',
        seniority: 'MID',
        descriptionText: 'Help customers.',
        existingSkills: ['Collaboration'],
      },
    );
    expect(data.skills.length).toBeGreaterThan(0);
    expect(data.skills.map((s) => s.name)).not.toContain('Collaboration');
  });

  it('fails like a missing key for prompts it has no answer for', async () => {
    await expect(setup().generateText(ctx, 'not-in-demo', { x: 'hi' })).rejects.toBeInstanceOf(
      LlmUnavailableError,
    );
  });
});
