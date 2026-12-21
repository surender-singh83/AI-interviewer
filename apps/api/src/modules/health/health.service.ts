import type { HealthLiveResponse, HealthReadyResponse } from '@aiinterviewer/shared';

import type { Logger } from '../../lib/logger';
import { withTimeout } from '../../lib/with-timeout';

import type { HealthRepository } from './health.repository';

const DEFAULT_CHECK_TIMEOUT_MS = 2_000;

export function createHealthService(
  repository: HealthRepository,
  logger: Logger,
  { checkTimeoutMs = DEFAULT_CHECK_TIMEOUT_MS }: { checkTimeoutMs?: number } = {},
) {
  async function check(name: string, ping: () => Promise<void>): Promise<'up' | 'down'> {
    try {
      await withTimeout(ping(), checkTimeoutMs, `${name} check`);
      return 'up';
    } catch (err) {
      // Prisma messages span several lines; the last one carries the actual cause.
      const reason = (err as Error).message.trim().split('\n').filter(Boolean).at(-1);
      logger.warn({ dependency: name, reason }, 'Readiness check failed');
      return 'down';
    }
  }

  return {
    live(): HealthLiveResponse {
      return { status: 'ok', uptimeSeconds: process.uptime(), timestamp: new Date().toISOString() };
    },

    async ready(): Promise<HealthReadyResponse> {
      const [database, redis] = await Promise.all([
        check('database', repository.pingDatabase),
        check('redis', repository.pingRedis),
      ]);
      return {
        status: database === 'up' && redis === 'up' ? 'ok' : 'unavailable',
        checks: { database, redis },
        timestamp: new Date().toISOString(),
      };
    },
  };
}

export type HealthService = ReturnType<typeof createHealthService>;
