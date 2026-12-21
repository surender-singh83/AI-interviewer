import { loadEnvFile } from 'node:process';

import { createApp, createJobHandlers } from './app';
import { ConfigError, loadConfig, type AppConfig } from './config';
import { createLogger } from './lib/logger';
import { createSmtpMailer } from './lib/mailer';
import { createLocalStorage } from './lib/storage';
import { createConfiguredLlmProvider } from './modules/llm/llm.providers';
import { createPrismaClient } from './lib/prisma';
import { createRedisClient } from './lib/redis';
import { createShutdown, handleShutdownSignals } from './lib/shutdown';
import { startRetentionJob } from './modules/privacy/privacy.retention-job';
import { startSessionTimers } from './modules/sessions/sessions.timers';
import { createBullTemplateQueue, startTemplateWorker } from './modules/templates/templates.queue';
import {
  createBullEvaluationQueue,
  startEvaluationWorker,
} from './modules/evaluations/evaluations.queue';

/** Loads apps/api/.env if present. Real environment variables always win over the file. */
function loadDotEnv(): void {
  try {
    loadEnvFile('.env');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
}

function readConfigOrExit(): AppConfig {
  try {
    return loadConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      // The logger depends on config, so report straight to stderr and fail fast.
      process.stderr.write(`${err.message}\n`);
      process.exit(1);
    }
    throw err;
  }
}

function main(): void {
  loadDotEnv();
  const config = readConfigOrExit();
  const logger = createLogger(config);
  const prisma = createPrismaClient(config.databaseUrl, { poolMax: config.databasePoolMax });
  const redis = createRedisClient(config.redisUrl, logger);
  const mailer = createSmtpMailer(config.email);
  const storage = createLocalStorage(config.storage.localDir);

  const llm = createConfiguredLlmProvider(config.llm);
  const llmProvider = llm.provider;
  if (llm.missing) logger.warn(`${llm.missing} is not set; AI features are disabled`);
  if (llm.warning) logger.warn(llm.warning);

  const templateQueue = createBullTemplateQueue(config.redisUrl);
  // F09-S14: completed interviews are queued for evaluation; the F10 worker scores them.
  const evaluationQueue = createBullEvaluationQueue(config.redisUrl);
  const deps = {
    config,
    logger,
    prisma,
    redis,
    mailer,
    storage,
    llmProvider,
    templateQueue,
    evaluationQueue,
  };
  const app = createApp(deps);
  // Background jobs (F08-S4, F09-S7). Off where a separate worker process runs them (F14).
  const handlers = config.workers.enabled ? createJobHandlers(deps) : null;
  const templateWorker = handlers
    ? startTemplateWorker({
        redisUrl: config.redisUrl,
        concurrency: config.workers.templateConcurrency,
        logger,
        handle: handlers.templateGeneration,
      })
    : null;
  const evaluationWorker = handlers
    ? startEvaluationWorker({
        redisUrl: config.redisUrl,
        concurrency: config.workers.evaluationConcurrency,
        logger,
        handle: handlers.evaluation,
      })
    : null;
  const sessionTimers = handlers
    ? startSessionTimers({
        redisUrl: config.redisUrl,
        redis,
        intervalSeconds: config.sessions.timerIntervalSeconds,
        logger,
        sweep: handlers.sessionTimersSweep,
      })
    : null;
  const retentionJob = handlers
    ? startRetentionJob({
        redisUrl: config.redisUrl,
        redis,
        cron: config.workers.retentionCron,
        logger,
        purge: handlers.retentionPurge,
      })
    : null;
  const server = app.listen(config.port, () => {
    logger.info({ port: config.port, env: config.nodeEnv }, 'API listening');
  });

  const shutdown = createShutdown({
    server,
    logger,
    timeoutMs: config.shutdownTimeoutMs,
    resources: [
      // Workers first: let in-flight jobs finish while the database is still open.
      ...(templateWorker ? [{ name: 'template-worker', close: templateWorker.close }] : []),
      ...(evaluationWorker ? [{ name: 'evaluation-worker', close: evaluationWorker.close }] : []),
      ...(sessionTimers ? [{ name: 'session-timers', close: sessionTimers.close }] : []),
      ...(retentionJob ? [{ name: 'retention-job', close: retentionJob.close }] : []),
      { name: 'template-queue', close: templateQueue.close },
      { name: 'evaluation-queue', close: evaluationQueue.close },
      { name: 'prisma', close: () => prisma.$disconnect() },
      { name: 'redis', close: () => redis.quit() },
      { name: 'mailer', close: async () => mailer.close() },
    ],
  });
  handleShutdownSignals(shutdown);

  process.on('unhandledRejection', (reason) => {
    logger.error({ err: reason }, 'Unhandled promise rejection');
  });
  process.on('uncaughtException', (err) => {
    logger.fatal({ err }, 'Uncaught exception');
    void shutdown('uncaughtException').finally(() => {
      process.exitCode = 1;
    });
  });
}

main();
