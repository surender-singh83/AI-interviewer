import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import type { TestProject } from 'vitest/node';

import { TEMPLATE_DB } from './constants';

declare module 'vitest' {
  export interface ProvidedContext {
    /** Postgres URL without a database name; append one from createTestDatabase(). */
    pgServerUrl: string;
    redisUrl: string;
  }
}

const API_ROOT = fileURLToPath(new URL('../../..', import.meta.url));

let postgres: StartedPostgreSqlContainer | undefined;
let redis: StartedRedisContainer | undefined;

/**
 * F13-S2: one Postgres + one Redis container per test run (same major versions as docker compose).
 * Migrations are applied once to a template database; every test file then clones it in ~100ms
 * (see createTestDatabase), so suites are isolated and can run in parallel.
 */
export async function setup(project: TestProject): Promise<void> {
  [postgres, redis] = await Promise.all([
    new PostgreSqlContainer('postgres:16-alpine')
      .withDatabase(TEMPLATE_DB)
      .withUsername('test')
      .withPassword('test')
      .start(),
    new RedisContainer('redis:7-alpine').start(),
  ]);

  const templateUrl = postgres.getConnectionUri();
  execFileSync(process.execPath, [prismaCli(), 'migrate', 'deploy'], {
    cwd: API_ROOT,
    env: { ...process.env, DATABASE_URL: templateUrl },
    stdio: 'pipe',
  });

  project.provide('pgServerUrl', templateUrl.slice(0, templateUrl.lastIndexOf('/')));
  project.provide('redisUrl', redis.getConnectionUrl());
}

export async function teardown(): Promise<void> {
  await Promise.all([postgres?.stop(), redis?.stop()]);
}

function prismaCli(): string {
  return createRequire(import.meta.url).resolve('prisma/build/index.js');
}
