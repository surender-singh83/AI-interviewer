import { randomBytes } from 'node:crypto';

import type { Express } from 'express';
import { afterAll, beforeAll, beforeEach, inject } from 'vitest';

import { createApp, createJobHandlers, type AppDeps } from '../../app';
import type { AppConfig } from '../../config';
import { createMemoryMailer, type MailMessage } from '../../lib/mailer';
import { createPrismaClient, type PrismaClient } from '../../lib/prisma';
import { createMemoryStorage } from '../../lib/storage';
import { createFakeLlmProvider, type FakeLlmProvider } from '../../modules/llm/llm.fake';
import { PROMPT_IDS } from '../../modules/llm/prompts';
import { Redis } from '../../lib/redis';
import { createMemoryTemplateQueue } from '../../modules/templates/templates.queue';
import { createMemoryEvaluationQueue } from '../../modules/evaluations/evaluations.queue';
import { silentLogger, testConfig } from '../helpers';

import { TEMPLATE_DB } from './constants';

export interface IntegrationContext {
  app: Express;
  prisma: PrismaClient;
  redis: Redis;
  /** This file's Redis logical DB, for code that opens its own connections (BullMQ). */
  redisUrl: string;
  /** Emails "sent" by the app since the last reset (cleared before each test). */
  mail: MailMessage[];
  config: AppConfig;
  /** In-memory file storage (inspect `storage.files`). */
  storage: ReturnType<typeof createMemoryStorage>;
  /** Fake LLM: script replies with `llm.script(promptId, reply)`, inspect `llm.calls`. */
  llm: FakeLlmProvider;
  /** Queued interview-plan generations (F08-S4); `runQueuedJobs()` runs them like the worker. */
  templateQueue: ReturnType<typeof createMemoryTemplateQueue>;
  runQueuedJobs: () => Promise<void>;
  /** Evaluations queued for completed interviews (F09-S14); F10 adds the worker. */
  evaluationQueue: ReturnType<typeof createMemoryEvaluationQueue>;
  /** The scheduled timer job's handler (sweep + pending evaluations), as the worker runs it. */
  runSessionTimers: () => Promise<unknown>;
  /** Runs queued evaluations the way the worker would (F10-S7); returns jobs that failed every try. */
  runEvaluations: () => Promise<number>;
  /** The nightly retention purge (F12-S8), as the scheduled job runs it. */
  runRetentionPurge: () => Promise<{ organisations: number; erased: number; failed: number }>;
}

/**
 * Call once at the top of a `*.int.test.ts` file. Gives the file its own database (cloned from the
 * migrated template) and its own Redis logical DB, and wires the real app around them.
 * Tables are truncated before every test, so tests never depend on each other.
 */
export function setupIntegration(overrides: Partial<AppConfig> = {}): IntegrationContext {
  const ctx = {} as IntegrationContext;
  let admin: PrismaClient;
  const dbName = `test_${randomBytes(6).toString('hex')}`;

  beforeAll(async () => {
    const serverUrl = inject('pgServerUrl');
    admin = createPrismaClient(`${serverUrl}/postgres`);
    await admin.$executeRawUnsafe(`CREATE DATABASE "${dbName}" TEMPLATE "${TEMPLATE_DB}"`);

    // Files in one worker run sequentially, so one Redis logical DB per worker is enough.
    const redisDb = Number(process.env.VITEST_POOL_ID ?? 1) % 16;
    ctx.redisUrl = `${inject('redisUrl')}/${redisDb}`;
    ctx.redis = new Redis(ctx.redisUrl, { lazyConnect: false });
    await ctx.redis.flushdb();

    ctx.prisma = createPrismaClient(`${serverUrl}/${dbName}`);
    ctx.config = testConfig(overrides);
    const mailer = createMemoryMailer();
    ctx.storage = createMemoryStorage();
    ctx.llm = createFakeLlmProvider();
    ctx.templateQueue = createMemoryTemplateQueue();
    ctx.evaluationQueue = createMemoryEvaluationQueue();
    ctx.mail = mailer.sent;
    const deps: AppDeps = {
      config: ctx.config,
      logger: silentLogger,
      prisma: ctx.prisma,
      redis: ctx.redis,
      mailer,
      storage: ctx.storage,
      llmProvider: ctx.llm,
      templateQueue: ctx.templateQueue,
      evaluationQueue: ctx.evaluationQueue,
    };
    ctx.app = createApp(deps);
    const handlers = createJobHandlers(deps);
    ctx.runQueuedJobs = () => ctx.templateQueue.drain(handlers.templateGeneration);
    ctx.runSessionTimers = () => handlers.sessionTimersSweep();
    ctx.runRetentionPurge = () => handlers.retentionPurge();
    ctx.runEvaluations = () => ctx.evaluationQueue.drain(handlers.evaluation);
  });

  beforeEach(async () => {
    ctx.mail.length = 0;
    ctx.storage.files.clear();
    ctx.llm.calls.length = 0;
    // Every generated template gets the compliance review (F08-S5); clean unless a test says so.
    ctx.llm.script(PROMPT_IDS.questionCompliance, { toolInput: { flags: [] } });
    ctx.templateQueue.jobs.length = 0;
    ctx.evaluationQueue.jobs.length = 0;
    ctx.evaluationQueue.failNextEnqueues(0);
    await ctx.redis.flushdb();
    const tables = await ctx.prisma.$queryRaw<{ tablename: string }[]>`
      SELECT tablename FROM pg_tables
      WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
    if (tables.length > 0) {
      const list = tables.map((t) => `"public"."${t.tablename}"`).join(', ');
      await ctx.prisma.$executeRawUnsafe(`TRUNCATE ${list} CASCADE`);
    }
  });

  afterAll(async () => {
    await ctx.prisma?.$disconnect();
    ctx.redis?.disconnect();
    await admin?.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    await admin?.$disconnect();
  });

  return ctx;
}
