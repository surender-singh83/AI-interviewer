/**
 * LLM smoke test against the REAL Claude API (F07-S1/S6). Costs a few cents; run on demand only:
 *
 *   pnpm --filter api llm:smoke
 *
 * Needs ANTHROPIC_API_KEY in apps/api/.env (or the environment); with LLM_PROVIDER=github it
 * uses GITHUB_MODELS_TOKEN instead (caching then depends on the model). Makes three calls through
 * LlmService: a plain text call, the same call again (expects cacheReadTokens > 0 because the
 * long context block is cached), and the real extract-skills prompt. Prints token usage only;
 * no data is written to the database.
 */
/* eslint-disable no-console -- CLI script: printing results is its job */
import { loadEnvFile } from 'node:process';

import { z } from 'zod';

import { loadConfig } from '../src/config';
import { createLogger } from '../src/lib/logger';
import { createConfiguredLlmProvider } from '../src/modules/llm/llm.providers';
import { createLlmService } from '../src/modules/llm/llm.service';
import { ALL_PROMPTS } from '../src/modules/llm/prompts';
import { createPromptRegistry, definePrompt } from '../src/modules/llm/prompt.registry';

try {
  loadEnvFile('.env');
} catch {
  // No .env file: rely on the real environment.
}

const config = loadConfig();
const selected = createConfiguredLlmProvider(config.llm);
if (config.llm.provider === 'demo') {
  console.error('LLM_PROVIDER=demo has no real model to smoke-test. Use anthropic or github.');
  process.exit(1);
}
if (selected.missing) {
  console.error(`${selected.missing} is not set. Add it to apps/api/.env to run the smoke test.`);
  process.exit(1);
}
console.log(`Provider: ${config.llm.provider}, model: ${config.llm.models.classification}`);

// Prompt caching needs a long enough prefix (about 1-2k tokens depending on the model).
const longContext = Array.from(
  { length: 160 },
  (_, i) =>
    `Policy ${i + 1}: interviewers ask one clear question at a time, stay friendly and neutral, and never ask about personal characteristics.`,
).join('\n');

const smoke = definePrompt<{ n: number }>({
  id: 'smoke',
  version: 1,
  model: 'classification',
  feature: 'smoke-test',
  maxTokens: 20,
  inputSchema: z.object({ n: z.number() }),
  system: 'Reply with the single word "pong" followed by the number you are given.',
  buildContext: () => longContext,
  buildUser: (i) => `Number: ${i.n}`,
});

const llm = createLlmService({
  provider: selected.provider,
  registry: createPromptRegistry([smoke, ...ALL_PROMPTS] as never[]),
  usage: { record: async () => {}, tokensSince: async () => 0 },
  config,
  logger: createLogger({ logLevel: 'warn', nodeEnv: config.nodeEnv }),
});
const ctx = { orgId: '00000000-0000-4000-8000-000000000000' };

const first = await llm.generateText(ctx, 'smoke', { n: 1 });
console.log('1. text call:', JSON.stringify(first.text), first.usage);
const second = await llm.generateText(ctx, 'smoke', { n: 2 });
console.log('2. cached call:', JSON.stringify(second.text), second.usage);
console.log(
  second.usage.cacheReadTokens > 0
    ? '   prompt caching works (cacheReadTokens > 0)'
    : '   WARNING: no cache read; the cached prefix may be below the model minimum',
);

const skills = await llm.generateStructured(ctx, 'extract-skills', {
  title: 'Backend Engineer',
  seniority: 'SENIOR',
  descriptionText:
    'You will design and run TypeScript APIs on PostgreSQL, mentor two engineers and work with product managers on the roadmap. Experience with AWS is required.',
  existingSkills: [],
});
console.log(
  '3. extract-skills:',
  (skills.data as { skills: { name: string; weight: number }[] }).skills.map(
    (s) => `${s.name} (${s.weight})`,
  ),
  skills.usage,
);
