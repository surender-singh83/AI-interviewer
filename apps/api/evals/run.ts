/**
 * LLM eval runner (F13-S8). Calls the REAL Claude API and costs money: run it on prompt changes,
 * not in the PR test suite.
 *
 *   pnpm eval                                   # every suite, compared with its baseline
 *   pnpm eval -- --suite interview-plan         # one suite
 *   pnpm eval -- --case senior                  # only cases whose id contains "senior"
 *   pnpm eval -- --fake                         # offline dry run of the harness (no key, no cost)
 *   pnpm eval -- --update-baseline              # after review: save this run as the new baseline
 *
 * Needs ANTHROPIC_API_KEY in apps/api/.env (or the environment), or LLM_PROVIDER=github with
 * GITHUB_MODELS_TOKEN (a stand-in model: its baselines live in evals/baselines/github/). Only the
 * LLM settings are read. Reports go to evals/reports/ (gitignored); baselines live in
 * evals/baselines/ (committed).
 * Nothing is written to the database. Datasets are made up: never add real candidate or job data.
 */
/* eslint-disable no-console -- CLI script: printing results is its job */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { resolveLlmModels, type AppConfig } from '../src/config';
import { envSchema } from '../src/config/env';
import { createLogger } from '../src/lib/logger';
import { createConfiguredLlmProvider } from '../src/modules/llm/llm.providers';
import { createDefaultPromptRegistry } from '../src/modules/llm/prompts';

import { compareToBaseline, renderMarkdown } from './lib/report';
import { runSuite } from './lib/runner';
import type { SuiteReport } from './lib/types';
import { ALL_SUITES } from './suites';

const EVALS_DIR = dirname(fileURLToPath(import.meta.url));

const { values: args } = parseArgs({
  // `pnpm eval -- --fake` forwards the `--` separator itself; drop it.
  args: process.argv.slice(2).filter((a) => a !== '--'),
  options: {
    suite: { type: 'string' },
    case: { type: 'string' },
    fake: { type: 'boolean', default: false },
    'update-baseline': { type: 'boolean', default: false },
  },
  allowPositionals: false,
});

if (args.fake && args['update-baseline']) {
  console.error('A --fake run cannot become a baseline: it does not call the real model.');
  process.exit(2);
}

const suites = ALL_SUITES.filter((s) => !args.suite || s.id === args.suite);
if (suites.length === 0) {
  console.error(`Unknown suite "${args.suite}". Suites: ${ALL_SUITES.map((s) => s.id).join(', ')}`);
  process.exit(2);
}

try {
  loadEnvFile('.env');
} catch {
  // No .env file: rely on the real environment.
}

// Only the LLM settings: the eval must not depend on database, auth or email configuration.
const env = envSchema
  .pick({
    NODE_ENV: true,
    LLM_PROVIDER: true,
    ANTHROPIC_API_KEY: true,
    GITHUB_MODELS_TOKEN: true,
    GITHUB_MODELS_BASE_URL: true,
    LLM_MODEL_INTERVIEWER: true,
    LLM_MODEL_GENERATION: true,
    LLM_MODEL_EVALUATION: true,
    LLM_MODEL_CLASSIFICATION: true,
    LLM_TIMEOUT_MS: true,
    LLM_MAX_RETRIES: true,
  })
  .parse(process.env);

if (env.LLM_PROVIDER === 'demo' && !args.fake) {
  console.error('LLM_PROVIDER=demo is not a real model. Use anthropic or github, or --fake.');
  process.exit(2);
}

const llmConfig: AppConfig['llm'] = {
  provider: env.LLM_PROVIDER,
  apiKey: env.ANTHROPIC_API_KEY,
  github: { token: env.GITHUB_MODELS_TOKEN, baseUrl: env.GITHUB_MODELS_BASE_URL },
  models: resolveLlmModels(env.LLM_PROVIDER, env),
  timeoutMs: env.LLM_TIMEOUT_MS,
  maxRetries: env.LLM_MAX_RETRIES,
  orgMonthlyTokenBudget: 0,
  budgetWarnRatio: 0.8,
};

const selected = createConfiguredLlmProvider(llmConfig);
if (!args.fake && selected.missing) {
  console.error(
    `${selected.missing} is not set. Add it to apps/api/.env, or use --fake for an offline dry run.`,
  );
  process.exit(1);
}
if (!args.fake && selected.warning) console.warn(selected.warning);

const provider = args.fake ? undefined : selected.provider;
// Results from a stand-in provider are not comparable with Claude's, so they get their own
// baselines (evals/baselines/<provider>/); the Claude baselines stay at the top level.
const baselineDir =
  llmConfig.provider === 'anthropic'
    ? join(EVALS_DIR, 'baselines')
    : join(EVALS_DIR, 'baselines', llmConfig.provider);
const registry = createDefaultPromptRegistry();
const logger = createLogger({ logLevel: 'warn', nodeEnv: env.NODE_ENV });

async function readBaseline(path: string): Promise<SuiteReport | null> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as SuiteReport;
  } catch {
    return null;
  }
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
let regressed = false;

for (const suite of suites) {
  console.log(`\n▶ ${suite.id}${args.fake ? ' (fake)' : ''}`);
  const report = await runSuite({
    suite,
    registry,
    config: { llm: llmConfig },
    logger,
    provider,
    filter: args.case,
    onCase: (r) => {
      const failed = (r.checks ?? []).filter((c) => !c.passed).map((c) => c.name);
      const status = r.error
        ? `error: ${r.error}`
        : failed.length
          ? `issues: ${failed.join(', ')}`
          : 'pass';
      console.log(`  ${r.caseId}: ${status} (${(r.latencyMs / 1000).toFixed(1)} s)`);
    },
  });

  const baselinePath = join(baselineDir, `${suite.id}.json`);
  // A partial run (--case) or a fake run is not comparable with a full real baseline.
  const comparable = !args.fake && !args.case;
  const baseline = comparable ? await readBaseline(baselinePath) : null;
  const comparison = baseline ? compareToBaseline(report, baseline) : null;
  if (comparison?.regressions.length) regressed = true;

  const outDir = join(EVALS_DIR, 'reports', suite.id);
  await mkdir(outDir, { recursive: true });
  const base = join(outDir, `${stamp}${args.fake ? '-fake' : ''}`);
  await writeFile(`${base}.json`, `${JSON.stringify(report, null, 2)}\n`);
  await writeFile(`${base}.md`, renderMarkdown(report, comparison));

  const s = report.summary;
  console.log(
    `  ${s.cases - s.errored}/${s.cases} cases scored · ${s.usage.inputTokens} in / ${s.usage.outputTokens} out tokens`,
  );
  if (comparison) {
    console.log(
      comparison.regressions.length
        ? `  REGRESSED vs baseline: ${comparison.regressions.join(', ')}`
        : '  no regressions vs baseline',
    );
  } else if (comparable) {
    console.log('  no baseline yet (review the report, then run with --update-baseline)');
  }
  console.log(`  report: ${relative(process.cwd(), `${base}.md`)}`);

  if (args['update-baseline']) {
    if (args.case) {
      console.error('  not saved as baseline: --case runs only part of the dataset');
    } else {
      await mkdir(dirname(baselinePath), { recursive: true });
      await writeFile(baselinePath, `${JSON.stringify(report, null, 2)}\n`);
      console.log(`  baseline saved: ${relative(process.cwd(), baselinePath)}`);
    }
  }
}

// Reports inform, they do not gate; a non-zero exit still makes regressions visible in scripts.
process.exitCode = regressed ? 1 : 0;
