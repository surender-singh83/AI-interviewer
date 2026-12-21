import express, { type Express } from 'express';
import { vi } from 'vitest';

import { createApp, type AppDeps } from '../app';
import type { AppConfig } from '../config';
import { createLogger, type Logger } from '../lib/logger';
import { createMemoryMailer } from '../lib/mailer';
import { createMemoryStorage } from '../lib/storage';
import { createFakeLlmProvider } from '../modules/llm/llm.fake';
import { createMemoryTemplateQueue } from '../modules/templates/templates.queue';
import { createMemoryEvaluationQueue } from '../modules/evaluations/evaluations.queue';
import type { PrismaClient } from '../lib/prisma';
import type { Redis } from '../lib/redis';
import { errorHandler, notFoundHandler } from '../middleware/error-handler';
import { requestLogger } from '../middleware/request-logger';

/** Config for tests: no env needed, silent logs, everything else at its default. */
export function testConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    nodeEnv: 'test',
    isProduction: false,
    port: 0,
    logLevel: 'silent',
    databaseUrl: 'postgresql://test:test@localhost:5433/test',
    redisUrl: 'redis://localhost:6379',
    corsOrigins: ['http://localhost:3000'],
    bodyLimit: '1kb',
    costlyRateLimit: { windowMs: 600_000, aiMax: 1000, exportMax: 1000, sessionMessagesMax: 1000 },
    rateLimit: { windowMs: 60_000, max: 1_000 },
    trustProxy: 0,
    shutdownTimeoutMs: 1_000,
    docsEnabled: true,
    auth: {
      jwtAccessSecret: 'test-jwt-secret-that-is-at-least-32-chars',
      accessTokenTtlSeconds: 900,
      refreshTokenTtlDays: 7,
      cookieSecure: false,
      rateLimit: { windowMs: 60_000, maxFailedLogins: 5, max: 1_000 },
    },
    webAppUrl: 'http://localhost:3000',
    storage: { localDir: 'storage-test', clamav: null },
    candidates: { inviteTtlDays: 7, sessionTtlMinutes: 240, rateLimitMax: 1_000 },
    llm: {
      provider: 'anthropic',
      demoDelayMs: 0,
      models: {
        interviewer: 'claude-sonnet-5-5',
        generation: 'claude-sonnet-5-5',
        evaluation: 'claude-opus-5-5',
        classification: 'claude-haiku-5-5',
      },
      timeoutMs: 5_000,
      maxRetries: 0,
      orgMonthlyTokenBudget: 0,
      budgetWarnRatio: 0.8,
    },
    workers: {
      enabled: false,
      templateConcurrency: 1,
      evaluationConcurrency: 1,
      retentionCron: '0 3 * * *',
    },
    sessions: {
      timerIntervalSeconds: 15,
      pauseAfterInactiveSeconds: 600,
      abandonAfterInactiveSeconds: 1_800,
      timeWarningMinutes: [5, 1],
      timeUpGraceSeconds: 30,
      maxFollowUpsPerQuestion: 2,
      connectionTtlSeconds: 45,
    },
    email: {
      smtpHost: 'localhost',
      smtpPort: 1025,
      smtpSecure: false,
      from: 'AI Interviewer <no-reply@example.com>',
    },
    ...overrides,
  };
}

export const silentLogger: Logger = createLogger({ logLevel: 'silent', nodeEnv: 'test' });

/** A logger that records every JSON log line, for asserting on log content. */
export function captureLogger(): { logger: Logger; lines: Record<string, unknown>[] } {
  const lines: Record<string, unknown>[] = [];
  const logger = createLogger(
    { logLevel: 'info', nodeEnv: 'test' },
    { write: (msg: string) => void lines.push(JSON.parse(msg) as Record<string, unknown>) },
  );
  return { logger, lines };
}

/**
 * Offline stand-ins for Prisma and Redis. They implement only what F02 uses; extend them as
 * modules need more. DB-backed integration tests use Testcontainers instead (F13-S2).
 */
export function stubPrisma(overrides: Record<string, unknown> = {}): PrismaClient {
  return {
    $queryRaw: vi.fn().mockResolvedValue([{ ok: 1 }]),
    $disconnect: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } as unknown as PrismaClient;
}

export function stubRedis(overrides: Record<string, unknown> = {}): Redis {
  return {
    status: 'ready',
    ping: vi.fn().mockResolvedValue('PONG'),
    quit: vi.fn().mockResolvedValue('OK'),
    ...overrides,
  } as unknown as Redis;
}

export function testDeps(overrides: Partial<AppDeps> = {}): AppDeps {
  return {
    config: testConfig(),
    logger: silentLogger,
    prisma: stubPrisma(),
    redis: stubRedis(),
    mailer: createMemoryMailer(),
    storage: createMemoryStorage(),
    llmProvider: createFakeLlmProvider(),
    templateQueue: createMemoryTemplateQueue(),
    evaluationQueue: createMemoryEvaluationQueue(),
    ...overrides,
  };
}

/** The real app, wired with offline stubs. */
export function createTestApp(overrides: Partial<AppDeps> = {}): Express {
  return createApp(testDeps(overrides));
}

/**
 * Minimal app with the real request-id, JSON, 404 and error middleware around `mount`, for testing
 * a middleware or router in isolation.
 */
export function createMiddlewareTestApp(
  mount: (app: Express) => void,
  logger: Logger = silentLogger,
): Express {
  const app = express();
  app.use(requestLogger(logger));
  app.use(express.json({ limit: '1kb' }));
  mount(app);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
